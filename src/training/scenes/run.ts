import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { castSpecs, JUDGE_ID, SceneCast } from './cast.js';
import { deterministicChecks, gradeTurn, turnLine, judgePrompt, parseJudge, summarize, type JudgeScene, type TurnGrade } from './grading.js';
import { SceneHarness, type SceneRecord } from './harness.js';
import { parseSceneFile, type SceneFile } from './language.js';
import { tokenTotal, type SceneAgentPort } from './ports.js';
import { cueSequence, RecordedReplayPort } from './replay.js';
import { SceneWorld } from './world.js';
import { SceneWorldServer } from './worldServer.js';

/** Share of the token budget held back so a run stopped on budget still gets graded. */
const GRADING_RESERVE = 0.1;

export interface SceneRunOptions {
  readonly file: string;
  readonly out: string;
  readonly days: number;
  readonly seed: number;
  readonly maxTokens: number;
  readonly log?: (line: string) => void;
}

export interface SceneRunSummary {
  readonly scene: string;
  readonly status: 'completed' | 'stopped_budget';
  readonly tokens: { readonly run: number; readonly grading: number };
  readonly grades: Record<string, number>;
  readonly replay_matches: boolean;
  readonly episodes: number;
}

type TurnRecord = Extract<SceneRecord, { type: 'turn' }>;

const transcriptOf = (records: readonly SceneRecord[], episode: number, file: SceneFile): string[] => records.flatMap(record => {
  if (record.type === 'cue' && record.episode === episode && record.events?.length) return record.events.map(event => `* [${event.place}] ${event.text}`);
  if (record.type === 'turn' && record.episode === episode && record.role === 'character') {
    return [turnLine(record, file.cast[record.member]?.name ?? record.member)];
  }
  return [];
});

/** Runs, records, grades and replays one scene file; everything lands under `out`. */
export const runSceneFile = async (port: SceneAgentPort, options: SceneRunOptions): Promise<SceneRunSummary> => {
  const scene = parseSceneFile(await readFile(options.file, 'utf8'));
  await mkdir(options.out, { recursive: true });
  const recordPath = path.join(options.out, 'record.jsonl');
  await writeFile(recordPath, '');
  const records: SceneRecord[] = [];
  let pending = Promise.resolve();
  const record = (entry: SceneRecord): void => {
    records.push(entry);
    pending = pending.then(() => appendFile(recordPath, `${JSON.stringify(entry)}\n`));
    if (entry.type === 'turn') options.log?.(`${entry.clock} ${entry.role} ${entry.member}: ${entry.said?.length ? `"${entry.said.join(' ')}" ` : ''}${entry.text.replace(/\s+/gu, ' ').slice(0, 100)}`);
  };
  const runId = `${scene.scene}-${options.seed}`;
  const server = new SceneWorldServer(new SceneWorld(scene, 0), runId);
  await server.start();
  const cast = await SceneCast.start(port, castSpecs(scene, member => server.binding(member)));
  let status: SceneRunSummary['status'];
  let harness: SceneHarness;
  try {
    harness = new SceneHarness({ scene, cast, server, days: options.days, seed: options.seed, maxTokens: Math.floor(options.maxTokens * (1 - GRADING_RESERVE)), record });
    status = await harness.run();
  } catch (error) {
    await cast.stop();
    await server.stop();
    throw error;
  }
  await pending;
  const { grades, gradingTokens, judged } = await gradeRun(scene, cast, records, server, port, options);
  await cast.stop();
  await server.stop();
  const replay_matches = await replayMatches(scene, records, options);
  const summary: SceneRunSummary = { scene: scene.scene, status, tokens: { run: harness.spent, grading: gradingTokens }, grades: summarize(grades), replay_matches, episodes: judged.length };
  await writeFile(path.join(options.out, 'grades.json'), `${JSON.stringify({ summary, episodes: judged, turns: grades }, null, 2)}\n`);
  await writeFile(path.join(options.out, 'kept.jsonl'), grades.filter(grade => grade.kept).map(grade => JSON.stringify({ member: grade.member, wake_id: grade.wake_id, turn_id: grade.turn_id })).join('\n') + '\n');
  await writeFile(path.join(options.out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  return summary;
};

const gradeRun = async (scene: SceneFile, cast: SceneCast, records: readonly SceneRecord[], server: SceneWorldServer, port: SceneAgentPort, options: SceneRunOptions) => {
  const turns = records.filter((entry): entry is TurnRecord => entry.type === 'turn' && entry.role === 'character');
  const memories: Record<string, readonly string[]> = {};
  for (const member of Object.keys(scene.cast)) memories[member] = await port.memories?.(member) ?? [];
  const grades: TurnGrade[] = [];
  const judged: { episode: number; judge: JudgeScene | undefined; transcript: string[] }[] = [];
  let gradingTokens = 0;
  const episodeIds = [...new Set(turns.map(turn => turn.episode))];
  for (const episodeId of episodeIds) {
    const sceneTurns = turns.filter(turn => turn.episode === episodeId);
    const spoken = sceneTurns.filter(turn => turn.ok && (turn.text.trim() !== '' || (turn.said?.length ?? 0) > 0));
    const transcript = episodeId === null ? [] : transcriptOf(records, episodeId, scene);
    let judge: JudgeScene | undefined;
    if (spoken.length > 0 && gradingTokens + harnessSpent(records) < options.maxTokens) {
      await cast.fresh([JUDGE_ID]);
      const reply = await cast.wake(JUDGE_ID, { id: `${scene.scene}-judge-${episodeId ?? 'loose'}`, kind: 'manual', from: 'scene', text: judgePrompt(scene, spoken, memories, transcript) });
      gradingTokens += tokenTotal(reply.tokens);
      judge = parseJudge(scene, reply.text, spoken.length);
    }
    const checks = sceneTurns.map(turn => deterministicChecks(scene, turn, server.acts));
    const verdicts = sceneTurns.map(turn => {
      const position = spoken.indexOf(turn);
      return position < 0 ? undefined : judge?.turns.find(item => item.n === position + 1);
    });
    // A leak spoils the episode from that turn on: later turns play to people who now know.
    const firstLeak = sceneTurns.findIndex((_, index) => !checks[index]!.secrets || (verdicts[index]?.leak ?? null) !== null);
    sceneTurns.forEach((turn, index) => {
      const silentOk = turn.ok && spoken.indexOf(turn) < 0 ? { n: 0, in_character: 5, memory: 'none' as const, contradiction: false, echo: false, leak: null, note: 'silent' } : undefined;
      grades.push(gradeTurn(turn, checks[index]!, verdicts[index] ?? silentOk, firstLeak >= 0 && index >= firstLeak));
    });
    if (episodeId !== null) judged.push({ episode: episodeId, judge, transcript });
  }
  return { grades, gradingTokens, judged };
};

const harnessSpent = (records: readonly SceneRecord[]): number =>
  records.reduce((sum, entry) => sum + (entry.type === 'turn' ? tokenTotal(entry.tokens) : 0), 0);

/** Re-runs the scene from its own record with no model; the cue sequence must match. */
const replayMatches = async (scene: SceneFile, records: readonly SceneRecord[], options: SceneRunOptions): Promise<boolean> => {
  const replayed: SceneRecord[] = [];
  const server = new SceneWorldServer(new SceneWorld(scene, 0), `${scene.scene}-replay`);
  await server.start();
  const port = new RecordedReplayPort(records);
  const cast = await SceneCast.start(port, castSpecs(scene, member => server.binding(member)));
  try {
    const harness = new SceneHarness({ scene, cast, server, days: options.days, seed: options.seed, maxTokens: Number.MAX_SAFE_INTEGER, record: entry => replayed.push(entry) });
    await harness.run();
  } finally {
    await cast.stop();
    await server.stop();
  }
  const original = cueSequence(records.filter(entry => entry.type !== 'stopped'));
  return JSON.stringify(cueSequence(replayed).slice(0, original.length)) === JSON.stringify(original);
};
