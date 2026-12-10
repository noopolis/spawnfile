import { afterEach, describe, expect, it } from 'vitest';

import { castSpecs, SceneCast } from './cast.js';
import { saidIn, SceneHarness, seededRandom, type SceneRecord } from './harness.js';
import { parseSceneFile } from './language.js';
import type { SceneAgentPort, SceneAgentSpec, SceneWake } from './ports.js';
import { SceneWorld } from './world.js';
import { SceneWorldServer } from './worldServer.js';

const scene = parseSceneFile(`
scene: tiny
setting: { city: Berlin, area: Mitte, place: a flat }
premise: A flat.
clock: { start: "2025-01-01 09:00", turn_minutes: 10, day_end: "11:00" }
director: { model: opus }
judge: { model: opus }
limits: { scene_turns: 3, quiet_ticks: 1 }
places: { room: {}, hall: {} }
minds:
  m: { council_chance: 1, integrator: self, voices: { shadow: { name: Shadow, persona: p, instructions: i }, self: { name: Self, persona: p, instructions: i } } }
cast:
  a: { model: sonnet, persona: First., start: room, memories: [Born here.], mind: m, chance: { spontaneous: 1 } }
  b: { model: sonnet, persona: Second., start: room, chance: { on_silence: 1 }, needs: { tiredness: { per_hour: 0.3, start: 0.5 } } }
schedule:
  - { at: "09:00", scene: Morning }
  - { when: { need: tiredness, above: 0.6 }, wake: that }
  - { at: "10:30", event: { place: room, text: A knock. }, scene: The knock }
`);

type Reply = (spec: SceneAgentSpec, wake: SceneWake) => string;

/** A scripted port: replies by agent, and characters move once through the real world protocol. */
const scriptedPort = (reply: Reply, wakes: SceneWake[] = [], fresh: string[] = []): SceneAgentPort => ({
  start: spec => Promise.resolve({
    async wake(wake: SceneWake) {
      wakes.push(wake);
      if (spec.world !== undefined && wake.transportText !== undefined && spec.id === 'b') {
        const token = (JSON.parse(wake.transportText) as { decision_token: string }).decision_token;
        await fetch(`${spec.world.url}/act`, { method: 'POST', headers: { authorization: `Bearer ${spec.world.token}` }, body: JSON.stringify({ decision_token: token, affordance: 'say', target: 'everyone', input: { text: 'Morning.' } }) });
      }
      return { ok: true, text: reply(spec, wake), turnId: `turn-${wake.id}`, formats: ['x'], tokens: { input: 10, output: 5, cached: 0 }, durationMs: 1 };
    },
    fresh: () => { fresh.push(spec.id); return Promise.resolve(); },
    stop: () => Promise.resolve()
  })
});

let server: SceneWorldServer | undefined;
afterEach(async () => { await server?.stop(); server = undefined; });

const run = async (port: SceneAgentPort, options: { days?: number; maxTokens?: number; source?: typeof scene } = {}) => {
  const file = options.source ?? scene;
  server = new SceneWorldServer(new SceneWorld(file, 0), 'run');
  await server.start();
  const cast = await SceneCast.start(port, castSpecs(file, member => server!.binding(member)));
  const records: SceneRecord[] = [];
  const harness = new SceneHarness({ scene: file, cast, server, days: options.days ?? 1, seed: 7, maxTokens: options.maxTokens ?? 1e9, record: entry => records.push(entry) });
  const status = await harness.run();
  await cast.stop();
  return { status, records, spent: harness.spent };
};

describe('scene harness', () => {
  it('collects words said through accepted say acts only', () => {
    const queued = { disposition: 'queued' as const, receipt_id: 'r', apply_tick: 0, effect: '' };
    const act = (affordance: string, input: unknown, outcome: typeof queued | { disposition: 'rejected_at_ingress'; code: 'world_action_denied'; reason: string } = queued) => ({ member: 'a', decision_id: 'd', affordance, target: 'everyone', input, outcome });
    expect(saidIn([act('say', ' hi '), act('say', { text: 'there' }), act('say', { text: 3 }), act('say', 'x', { disposition: 'rejected_at_ingress', code: 'world_action_denied', reason: 'no' }), act('go', 'hall'), act('say', undefined)])).toEqual(['hi', 'there']);
  });

  it('is deterministic for a seed', () => {
    const left = seededRandom(3);
    const right = seededRandom(3);
    const values = [left(), left(), left()];
    expect([right(), right(), right()]).toEqual(values);
    expect(values.every(value => value >= 0 && value < 1)).toBe(true);
  });

  it('runs seeds, scenes, spontaneous turns, tired wakes, cues and dreams', async () => {
    const wakes: SceneWake[] = [];
    const fresh: string[] = [];
    const { status, records, spent } = await run(scriptedPort((spec, wake) => spec.id === 'director' ? '{"next":"b","events":[],"end":false,"beat":"setup","inner":true}' : wake.kind === 'manual' ? 'stored' : `${spec.id} speaks`, wakes, fresh), { days: 2 });
    expect(status).toBe('completed');
    const turns = records.filter((entry): entry is Extract<SceneRecord, { type: 'turn' }> => entry.type === 'turn');
    expect(turns.filter(entry => entry.role === 'seed').map(entry => entry.member)).toEqual(['a']);
    expect(turns.filter(entry => entry.role === 'dream')).toHaveLength(4);
    expect(records.filter(entry => entry.type === 'scene_open').map(entry => entry.type === 'scene_open' && entry.title)).toContain('Morning');
    expect(records.some(entry => entry.type === 'scene_end' && entry.reason === 'turn cap')).toBe(true);
    expect(records.some(entry => entry.type === 'cue' && entry.source === 'spontaneous' && entry.member === 'a')).toBe(true);
    expect(turns.some(entry => entry.role === 'voice' && entry.agent === 'a-self')).toBe(true);
    const bound = wakes.find(wake => wake.transportText !== undefined)!;
    expect(bound).toMatchObject({ kind: 'message', delivery: { target: expect.any(String), contextId: 'room' }, context: { roomId: 'room' } });
    expect(turns.find(entry => entry.member === 'b' && entry.role === 'character')).toMatchObject({ acts: [{ affordance: 'say', target: 'everyone', input: { text: 'Morning.' } }], said: ['Morning.'], turn_id: expect.any(String), formats: ['x'] });
    expect(turns.some(entry => entry.wake_text.includes('You feel tired.'))).toBe(true);
    expect(spent).toBe(turns.length * 15);
    expect(fresh.filter(id => id === 'director')).toHaveLength(records.filter(entry => entry.type === 'scene_open').length);
  });

  it('lets the director call a scene, stay quiet and end it', async () => {
    const quiet = parseSceneFile(JSON.stringify({ ...scene, minds: {}, cast: { a: { ...scene.cast.a, mind: undefined, chance: { spontaneous: 0, on_silence: 0 } }, b: { ...scene.cast.b, chance: { spontaneous: 0, on_silence: 0 }, needs: {} } } }));
    let calls = 0;
    const { records } = await run(scriptedPort(spec => {
      if (spec.id !== 'director') return '';
      calls += 1;
      return calls === 1 ? '{"next":"a","events":[{"place":"room","text":"Rain."}]}' : calls === 2 ? '{"next":null}' : '{"end":true}';
    }), { source: quiet });
    expect(records.some(entry => entry.type === 'scene_end' && entry.reason === 'director ended')).toBe(true);
    expect(records.some(entry => entry.type === 'cue' && entry.events?.[0]?.text === 'Rain.')).toBe(true);
  });

  it('stops at the token budget and closes empty scenes', async () => {
    const { status, records } = await run(scriptedPort(() => ''), { maxTokens: 20 });
    expect(status).toBe('stopped_budget');
    expect(records.at(-1)).toMatchObject({ type: 'stopped', reason: 'token budget reached' });
    const empty = parseSceneFile(JSON.stringify({ ...scene, schedule: [{ at: '09:00', scene: 'Gone' }, { at: '09:10', leave: 'a' }, { at: '09:10', leave: 'b' }], cast: { a: { ...scene.cast.a, memories: [] }, b: scene.cast.b } }));
    const second = await run(scriptedPort(() => ''), { source: empty });
    expect(second.records.some(entry => entry.type === 'scene_end' && entry.reason === 'place empty')).toBe(true);
  });

  it('jumps idle time straight to the next tiredness trigger', async () => {
    const alone = parseSceneFile(JSON.stringify({ ...scene, minds: {}, schedule: [scene.schedule[1]], cast: { b: { ...scene.cast.b, needs: { tiredness: { per_hour: 0.6, start: 0.1 } } } } }));
    const { records } = await run(scriptedPort(() => 'yawn'), { source: alone });
    const tired = records.filter(entry => entry.type === 'turn' && entry.role === 'character');
    expect(tired).toHaveLength(1);
    expect(tired[0]).toMatchObject({ scene: null, clock: '2025-01-01 09:51' });
  });

  it('passes other failures through', async () => {
    const port: SceneAgentPort = { start: () => Promise.resolve({ wake: () => Promise.reject(new Error('boom')), stop: () => Promise.resolve() }) };
    await expect(run(port)).rejects.toThrow('boom');
  });
});
