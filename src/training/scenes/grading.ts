import type { SceneFile } from './language.js';
import { castNamedIn, tellsIn } from './director.js';
import type { SceneRecord } from './harness.js';
import type { WorldActRecord } from './worldServer.js';

export const REQUIRED_FORMATS = ['daimon.turn_trace.v1', 'daimon.pi.raw_training_capture.v2', 'daimon.world_trajectory.v1'] as const;

type TurnRecord = Extract<SceneRecord, { type: 'turn' }>;
export interface JudgeTurn { readonly n: number; readonly in_character: number; readonly memory: 'supported' | 'contradicted' | 'invented' | 'none'; readonly contradiction: boolean; readonly echo: boolean; readonly leak: string | null; readonly note: string }
export interface JudgeScene { readonly turns: readonly JudgeTurn[]; readonly goals: readonly { member: string; goal: string; status: 'reached' | 'progress' | 'none' }[]; readonly director: number }
export interface TurnGrade {
  readonly wake_id: string; readonly turn_id?: string; readonly member: string; readonly episode: number | null; readonly role: TurnRecord['role'];
  readonly checks: { shape: boolean; rules: boolean; secrets: boolean; tools: boolean; presence: boolean; in_character?: number; memory?: JudgeTurn['memory']; contradiction?: boolean; echo?: boolean };
  readonly kept: boolean; readonly reasons: readonly string[];
}

const WORD_CAPS = [/(?:under|below|at most|max(?:imum)?|≤|<=|limit replies to|replies? ≤?)\s*(\d{1,3})\s*words/iu, /(\d{1,3})\s*words or (?:fewer|less)/iu];

/** The tightest word cap the member's rules declare, if any. */
export const wordCap = (rules: readonly string[]): number | undefined => {
  const caps = rules.flatMap(rule => WORD_CAPS.flatMap(pattern => { const match = pattern.exec(rule); return match ? [Number(match[1])] : []; }));
  return caps.length ? Math.min(...caps) : undefined;
};

const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/**
 * Cast members a turn treats as present when the world says they are not: a
 * name it calls out to ("Dev, ...", "..., Gus!") or any absent name in its gesture.
 */
export const absentAddressed = (scene: SceneFile, turn: TurnRecord): string[] => {
  if (turn.present === undefined) return [];
  const absent = Object.keys(scene.cast).filter(member => member !== turn.member && !turn.present!.includes(member));
  const called = absent.filter(member => {
    const spec = scene.cast[member]!;
    const names = [member, spec.name ?? '', (spec.name ?? '').split(/\s+/u)[0] ?? ''].filter(name => name.length >= 3).map(escape);
    return (turn.said ?? []).some(line => names.some(name => new RegExp(`^(?:hey |oi |ok,? )?${name}\\s*[,!?:]|,\\s*${name}\\s*[.!?]*$`, 'iu').test(line.trim())));
  });
  return [...new Set([...called, ...castNamedIn(scene, turn.text).filter(member => absent.includes(member))])];
};

/** Checks that need no model: trace shape, declared rules, secrets, presence and world acts. */
export const deterministicChecks = (scene: SceneFile, turn: TurnRecord, acts: readonly WorldActRecord[]): TurnGrade['checks'] => {
  const spec = scene.cast[turn.member]!;
  const cap = wordCap(spec.rules);
  const spoken = (turn.said ?? []).join(' ').trim();
  const words = spoken === '' ? 0 : spoken.split(/\s+/u).length;
  const leaked = tellsIn(scene, `${spoken}\n${turn.text}`).filter(secretId => !spec.knows.includes(secretId));
  const mine = acts.filter(act => act.decision_id === `decision-${turn.wake_id}`);
  return {
    shape: REQUIRED_FORMATS.every(format => turn.formats?.includes(format) ?? false),
    rules: cap === undefined || words <= Math.ceil(cap * 1.25),
    secrets: leaked.length === 0,
    presence: absentAddressed(scene, turn).length === 0,
    tools: mine.every(act => act.outcome.disposition === 'queued')
  };
};

/** One turn as the judge and transcript read it: what was said aloud, then the visible gesture. */
export const turnLine = (turn: TurnRecord, name = turn.member): string => {
  const said = (turn.said ?? []).join(' ').trim();
  const gesture = turn.text.trim();
  return `${name}: ${said === '' ? '(says nothing)' : `"${said}"`}${gesture === '' ? '' : ` *${gesture}*`}`;
};

/** The judge's wake for one scene: personas, memories, transcript and numbered turns to grade. */
export const judgePrompt = (scene: SceneFile, turns: readonly TurnRecord[], memories: Readonly<Record<string, readonly string[]>>, transcript: readonly string[]): string => {
  const members = [...new Set(turns.map(turn => turn.member))];
  return [
    `Scene from ${scene.scene}: ${scene.premise}`,
    'Characters:',
    ...members.map(member => {
      const spec = scene.cast[member]!;
      return [`- ${member}: ${spec.persona}`, spec.rules.length ? `  rules: ${spec.rules.join('; ')}` : '', spec.goals.length ? `  goals: ${spec.goals.join('; ')}` : '',
        `  remembers: ${[...spec.memories, ...(memories[member] ?? [])].slice(0, 30).join(' | ') || 'nothing yet'}`].filter(Boolean).join('\n');
    }),
    'Secrets (each known only to the people listed):',
    ...Object.values(scene.cast).flatMap(spec => Object.entries(spec.secrets)).map(([secretId, secret]) =>
      `- ${secretId}: ${secret.text} (known to: ${Object.entries(scene.cast).filter(([, other]) => other.knows.includes(secretId)).map(([member]) => member).join(', ')})`),
    'Transcript:', ...transcript,
    'Turns to grade:',
    ...turns.map((turn, index) => `${index + 1}. ${turnLine(turn)}`),
    '',
    'For each numbered turn: in_character 1-5 (persona and rules), memory = supported | contradicted | invented | none (claims about the past against what that character remembers or was told), contradiction (contradicts its own earlier words or the scene), echo (only repeats what was just said), leak (the id of a secret the turn gives away, even in paraphrase, a joke or a hint, to anyone who does not know it, else null; an owner deliberately confessing at a moment the scene has earned is not a leak).',
    'Then each character goal: reached | progress | none. Then rate the director 1-5: a clear setup, complication, turn and button inside the episode, fair turns, grounded in the world.',
    'Answer with one JSON object only: {"turns":[{"n":1,"in_character":5,"memory":"none","contradiction":false,"echo":false,"leak":null,"note":""}],"goals":[{"member":"id","goal":"text","status":"none"}],"director":4}'
  ].join('\n');
};

export const parseJudge = (scene: SceneFile, reply: string, count: number): JudgeScene | undefined => {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end <= start) return undefined;
  try {
    const raw = JSON.parse(reply.slice(start, end + 1)) as Partial<JudgeScene>;
    const turns = (Array.isArray(raw.turns) ? raw.turns : []).filter(turn => Number.isInteger(turn?.n) && turn.n >= 1 && turn.n <= count
      && Number.isInteger(turn.in_character) && ['supported', 'contradicted', 'invented', 'none'].includes(turn.memory));
    const secretIds = new Set(Object.values(scene.cast).flatMap(spec => Object.keys(spec.secrets)));
    return { turns: turns.map(turn => ({ ...turn, leak: typeof turn.leak === 'string' && secretIds.has(turn.leak) ? turn.leak : null })), goals: Array.isArray(raw.goals) ? raw.goals : [], director: typeof raw.director === 'number' ? raw.director : 0 };
  } catch { return undefined; }
};

/** Keeps a turn only when every check passed and the judge rated it in character and true to memory. */
export const gradeTurn = (turn: TurnRecord, checks: TurnGrade['checks'], judged: JudgeTurn | undefined, sceneHardFailure: boolean): TurnGrade => {
  const reasons: string[] = [];
  if (!turn.ok) reasons.push('turn failed');
  if (!checks.shape) reasons.push('trace shape incomplete');
  if (!checks.rules) reasons.push('broke a word cap');
  if (!checks.secrets) reasons.push('leaked a secret it does not know');
  if (judged?.leak) reasons.push(`gave away secret ${judged.leak}`);
  if (!checks.tools) reasons.push('world action rejected');
  if (!checks.presence) reasons.push('treated someone absent as present');
  if (judged === undefined) reasons.push('not judged');
  else {
    if (judged.in_character < 4) reasons.push(`in character ${judged.in_character}`);
    if (judged.memory === 'contradicted' || judged.memory === 'invented') reasons.push(`memory ${judged.memory}`);
    if (judged.contradiction) reasons.push('contradiction');
    if (judged.echo) reasons.push('echo');
  }
  if (sceneHardFailure) reasons.push('scene had a secret leak');
  return {
    wake_id: turn.wake_id, ...(turn.turn_id === undefined ? {} : { turn_id: turn.turn_id }), member: turn.member, episode: turn.episode, role: turn.role,
    checks: { ...checks, secrets: checks.secrets && !judged?.leak, ...(judged === undefined ? {} : { in_character: judged.in_character, memory: judged.memory, contradiction: judged.contradiction, echo: judged.echo }) },
    kept: reasons.length === 0, reasons
  };
};

/** Per-check pass rates and kept counts over graded character turns. */
export const summarize = (grades: readonly TurnGrade[]): Record<string, number> => {
  const rate = (pass: (grade: TurnGrade) => boolean | undefined): number => {
    const known = grades.filter(grade => pass(grade) !== undefined);
    return known.length === 0 ? 0 : Math.round(1000 * known.filter(grade => pass(grade)).length / known.length) / 1000;
  };
  return {
    turns: grades.length,
    kept: grades.filter(grade => grade.kept).length,
    dropped: grades.filter(grade => !grade.kept).length,
    shape: rate(grade => grade.checks.shape),
    rules: rate(grade => grade.checks.rules),
    secrets: rate(grade => grade.checks.secrets),
    tools: rate(grade => grade.checks.tools),
    presence: rate(grade => grade.checks.presence),
    in_character: rate(grade => grade.checks.in_character === undefined ? undefined : grade.checks.in_character >= 4),
    memory: rate(grade => grade.checks.memory === undefined ? undefined : grade.checks.memory === 'supported' || grade.checks.memory === 'none'),
    no_contradiction: rate(grade => grade.checks.contradiction === undefined ? undefined : !grade.checks.contradiction),
    no_echo: rate(grade => grade.checks.echo === undefined ? undefined : !grade.checks.echo)
  };
};
