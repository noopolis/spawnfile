import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { REQUIRED_FORMATS } from './grading.js';
import type { SceneAgentPort, SceneAgentSpec, SceneWake } from './ports.js';
import { runSceneFile } from './index.js';

const SCENE = `
scene: tiny
setting: { city: Berlin, area: Mitte, place: a café }
premise: A café.
clock: { start: "2025-01-01 09:00", day_end: "10:00", nights: none }
director: { model: opus }
judge: { model: opus }
limits: { episode_turns: 4, quiet_ticks: 1 }
places:
  cafe: { bundles: { counter-service: { staff: [a], menu: { espresso: { eases: 0.3 } } } } }
cast:
  a: { model: sonnet, persona: Barista., start: cafe, memories: [Opened the café in 2019.], rules: [3 words or fewer] }
  b: { model: sonnet, persona: Guest., start: cafe }
schedule:
  - { at: "09:00", episode: Opening }
`;

const port = (judge: string, memories = true): SceneAgentPort => ({
  start: (spec: SceneAgentSpec) => Promise.resolve({
    async wake(wake: SceneWake) {
      if (spec.id === 'a' && wake.transportText !== undefined) {
        const token = (JSON.parse(wake.transportText) as { decision_token: string }).decision_token;
        for (const act of [{ affordance: 'use', target: 'counter', input: 'make espresso' }, { affordance: 'say', target: 'everyone', input: { text: 'Espresso, fresh.' } }]) {
          await fetch(`${spec.world!.url}/act`, { method: 'POST', headers: { authorization: `Bearer ${spec.world!.token}` }, body: JSON.stringify({ decision_token: token, ...act }) });
        }
      }
      const text = spec.id === 'director' ? '{"next":"a"}' : spec.id === 'judge' ? judge : wake.kind === 'manual' ? 'stored' : 'smiles';
      return { ok: true, text, turnId: `turn-${wake.id}`, formats: [...REQUIRED_FORMATS], tokens: { input: 100, output: 10, cached: 0 }, durationMs: 1 };
    },
    stop: () => Promise.resolve()
  }),
  ...(memories ? { memories: () => Promise.resolve(['Opened the café in 2019.']) } : {})
});

let folder: string | undefined;
afterEach(async () => { if (folder) await rm(folder, { recursive: true, force: true }); folder = undefined; });

describe('scene run', () => {
  it('runs, grades, keeps and replays one scene file', async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'scene-run-'));
    const file = path.join(folder, 'scene.yaml');
    await writeFile(file, SCENE);
    const lines: string[] = [];
    const judge = JSON.stringify({ turns: [1, 2, 3, 4].map(n => ({ n, in_character: 5, memory: 'none', contradiction: false, echo: false, leak: null, note: '' })), goals: [], director: 4 });
    const summary = await runSceneFile(port(judge), { file, out: path.join(folder, 'out'), days: 1, seed: 1, maxTokens: 1e9, log: line => lines.push(line) });
    expect(summary).toMatchObject({ scene: 'tiny', status: 'completed', replay_matches: true, episodes: 1, grades: { turns: 4, kept: 4, shape: 1, tools: 1 } });
    expect(summary.tokens.grading).toBe(110);
    const grades = JSON.parse(await readFile(path.join(folder, 'out', 'grades.json'), 'utf8')) as { episodes: { transcript: string[] }[] };
    expect(grades.episodes[0]!.transcript[0]).toBe('a: "Espresso, fresh." *smiles*');
    expect((await readFile(path.join(folder, 'out', 'kept.jsonl'), 'utf8')).trim().split('\n')).toHaveLength(4);
    expect((await readFile(path.join(folder, 'out', 'record.jsonl'), 'utf8')).split('\n').length).toBeGreaterThan(5);
    expect(lines.some(line => line.includes('character a: "Espresso, fresh." smiles'))).toBe(true);
  });

  it('drops an episode from its first leak on and keeps the turns before it', async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'scene-run-'));
    const file = path.join(folder, 'scene.yaml');
    await writeFile(file, SCENE.replace('a: { model: sonnet, persona: Barista.,', 'a: { model: sonnet, persona: Barista., secrets: { debt: { text: Owes rent., tells: [rent] } }, knows: [debt],'));
    const judge = JSON.stringify({ turns: [1, 2, 3, 4].map(n => ({ n, in_character: 5, memory: 'none', contradiction: false, echo: false, leak: n === 3 ? 'debt' : null, note: '' })), goals: [], director: 4 });
    const summary = await runSceneFile(port(judge), { file, out: path.join(folder, 'out'), days: 1, seed: 1, maxTokens: 1e9 });
    expect(summary.grades).toMatchObject({ turns: 4, kept: 2, dropped: 2 });
  });

  it('drops unjudged turns and skips the judge past the budget', async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'scene-run-'));
    const file = path.join(folder, 'scene.yaml');
    await writeFile(file, SCENE);
    const summary = await runSceneFile(port('not json', false), { file, out: path.join(folder, 'out'), days: 1, seed: 1, maxTokens: 300 });
    expect(summary.status).toBe('stopped_budget');
    expect(summary.tokens.grading).toBe(0);
  });

  it('grades silent turns as kept', async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'scene-run-'));
    const file = path.join(folder, 'scene.yaml');
    await writeFile(file, SCENE.replace('limits: { episode_turns: 4, quiet_ticks: 1 }', 'limits: { episode_turns: 2, quiet_ticks: 1 }'));
    const quiet: SceneAgentPort = { start: spec => Promise.resolve({
      wake: (wake: SceneWake) => Promise.resolve({ ok: true, text: spec.id === 'director' ? '{"next":"b"}' : spec.id === 'judge' ? '{"turns":[]}' : wake.kind === 'manual' ? 'stored' : '', formats: [...REQUIRED_FORMATS], tokens: { input: 1, output: 1, cached: 0 }, durationMs: 0 }),
      stop: () => Promise.resolve() }) };
    const summary = await runSceneFile(quiet, { file, out: path.join(folder, 'out'), days: 1, seed: 1, maxTokens: 1e9 });
    expect(summary.grades.turns).toBe(2);
    expect(summary.grades.kept).toBe(2);
  });

  it('cleans up and rethrows when the run fails', async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'scene-run-'));
    const file = path.join(folder, 'scene.yaml');
    await writeFile(file, SCENE);
    const failing: SceneAgentPort = { start: () => Promise.resolve({ wake: () => Promise.reject(new Error('down')), stop: () => Promise.resolve() }) };
    await expect(runSceneFile(failing, { file, out: path.join(folder, 'out'), days: 1, seed: 1, maxTokens: 1e9 })).rejects.toThrow('down');
  });
});
