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
clock: { start: "2025-01-01 09:00", episode_minutes: 2, day_end: "11:00" }
director: { model: opus }
judge: { model: opus }
limits: { episode_turns: 3, quiet_ticks: 1 }
places: { room: {}, hall: {} }
minds:
  m: { council_chance: 1, integrator: self, voices: { shadow: { name: Shadow, persona: p, instructions: i }, self: { name: Self, persona: p, instructions: i } } }
cast:
  a: { model: sonnet, persona: First., start: room, memories: [Born here.], mind: m, chance: { spontaneous: 1 } }
  b: { model: sonnet, persona: Second., start: room, chance: { on_silence: 1 }, needs: { tiredness: { per_hour: 0.3, start: 0.5 } } }
schedule:
  - { at: "09:00", episode: Morning }
  - { when: { need: tiredness, above: 0.6 }, wake: that }
  - { at: "10:30", event: { place: room, text: A knock. }, episode: The knock }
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

  it('runs seeds, episodes, spontaneous turns, tired wakes, cues and dreams in real seconds', async () => {
    const wakes: SceneWake[] = [];
    const fresh: string[] = [];
    const { status, records, spent } = await run(scriptedPort((spec, wake) => spec.id === 'director' ? '{"next":"b","events":[],"end":false,"beat":"setup","inner":true}' : wake.kind === 'manual' ? 'stored' : `${spec.id} speaks`, wakes, fresh), { days: 2 });
    expect(status).toBe('completed');
    const turns = records.filter((entry): entry is Extract<SceneRecord, { type: 'turn' }> => entry.type === 'turn');
    expect(turns.filter(entry => entry.role === 'seed').map(entry => entry.member)).toEqual(['a']);
    expect(turns.filter(entry => entry.role === 'dream')).toHaveLength(4);
    const opens = records.filter((entry): entry is Extract<SceneRecord, { type: 'episode_open' }> => entry.type === 'episode_open');
    expect(opens.map(entry => [entry.title, entry.clock])).toEqual([['Morning', '2025-01-01 09:00:00'], ['The knock', '2025-01-01 10:30:00'], ['Morning', '2025-01-02 09:00:00'], ['The knock', '2025-01-02 10:30:00']]);
    expect(opens[0]!.plan.map(beat => beat.beat)).toEqual(['setup', 'complication', 'turn', 'button']);
    expect(records.some(entry => entry.type === 'episode_end' && entry.reason === 'turn cap')).toBe(true);
    expect(records.some(entry => entry.type === 'cue' && entry.source === 'spontaneous' && entry.member === 'a')).toBe(true);
    expect(turns.some(entry => entry.role === 'voice' && entry.agent === 'a-self')).toBe(true);
    const bound = wakes.find(wake => wake.transportText !== undefined)!;
    expect(bound).toMatchObject({ kind: 'message', delivery: { target: expect.any(String), contextId: 'room' }, context: { roomId: 'room' } });
    const spoke = turns.find(entry => entry.member === 'b' && entry.role === 'character')!;
    expect(spoke).toMatchObject({ acts: [{ affordance: 'say', target: 'everyone', input: { text: 'Morning.' } }], said: ['Morning.'], present: ['a'], turn_id: expect.any(String), formats: ['x'] });
    const clocks = turns.filter(entry => entry.role === 'character' && entry.day === 0).map(entry => entry.clock);
    expect(clocks.slice(0, 5)).toEqual(['2025-01-01 09:00:00', '2025-01-01 09:00:02', '2025-01-01 09:00:04', '2025-01-01 10:30:00', '2025-01-01 10:30:03']);
    expect(turns.some(entry => entry.wake_text.includes('You feel tired.'))).toBe(true);
    expect(spent).toBe(turns.length * 15);
    expect(fresh.filter(id => id === 'director')).toHaveLength(opens.length);
  });

  it('lets the director plan, move people through real arrivals, stay quiet and end on the button', async () => {
    const quiet = parseSceneFile(JSON.stringify({ ...scene, minds: {}, cast: { a: { ...scene.cast.a, mind: undefined, chance: { spontaneous: 0, on_silence: 0 } }, b: { ...scene.cast.b, start: undefined, chance: { spontaneous: 0, on_silence: 0 }, needs: {} } } }));
    let calls = 0;
    const { records } = await run(scriptedPort((spec, wake) => {
      if (spec.id !== 'director') return '';
      if (wake.text.includes('Plan the episode')) return '{"beats":[{"beat":"setup","aim":"Rain sets in."}]}';
      calls += 1;
      return calls === 1 ? '{"next":"b","moves":[{"member":"b","to":"room"}],"events":[{"place":"room","text":"Rain."}]}' : calls === 2 ? '{"next":null}' : '{"end":true}';
    }), { source: quiet });
    expect(records.find(entry => entry.type === 'episode_open')).toMatchObject({ plan: [{ beat: 'setup', aim: 'Rain sets in.' }, { beat: 'complication', aim: '' }, { beat: 'turn', aim: '' }, { beat: 'button', aim: '' }] });
    expect(records.find(entry => entry.type === 'cue' && entry.source === 'director')).toMatchObject({ member: 'b', moves: [{ member: 'b', to: 'room' }], events: [{ place: 'room', text: 'Rain.' }] });
    expect(records.some(entry => entry.type === 'turn' && entry.member === 'b' && entry.role === 'character')).toBe(true);
    expect(records.some(entry => entry.type === 'episode_end' && entry.reason === 'button')).toBe(true);
  });

  it('stops at the token budget and closes empty episodes', async () => {
    const { status, records } = await run(scriptedPort(() => ''), { maxTokens: 20 });
    expect(status).toBe('stopped_budget');
    expect(records.at(-1)).toMatchObject({ type: 'stopped', reason: 'token budget reached' });
    const empty = parseSceneFile(JSON.stringify({ ...scene, schedule: [{ at: '09:00', episode: 'Gone' }, { at: '09:01', leave: 'a' }, { at: '09:01', leave: 'b' }], cast: { a: { ...scene.cast.a, memories: [], mind: undefined, chance: { spontaneous: 0, on_silence: 0 } }, b: { ...scene.cast.b, chance: { spontaneous: 0, on_silence: 0 } } } }));
    const second = await run(scriptedPort(() => '{"next":null}'), { source: empty });
    expect(second.records.some(entry => entry.type === 'episode_end' && entry.reason === 'place empty')).toBe(true);
  });

  it('gives an episode at an empty place one director cue to bring someone in', async () => {
    const hall = parseSceneFile(JSON.stringify({ ...scene, minds: {}, schedule: [{ at: '09:00', event: { place: 'hall', text: 'A bell.' }, episode: 'Hall' }],
      cast: { a: { ...scene.cast.a, mind: undefined, memories: [], chance: { spontaneous: 0, on_silence: 0 } }, b: { ...scene.cast.b, chance: { spontaneous: 0, on_silence: 0 }, needs: {} } } }));
    let calls = 0;
    const { records } = await run(scriptedPort((spec, wake) => {
      if (spec.id !== 'director') return 'nods';
      if (wake.text.includes('Plan the episode')) return '{"beats":[]}';
      calls += 1;
      return calls === 1 ? '{"next":"b","moves":[{"member":"b","to":"hall"}]}' : '{"end":true}';
    }), { source: hall });
    expect(records.some(entry => entry.type === 'turn' && entry.member === 'b' && entry.role === 'character')).toBe(true);
    expect(records.find(entry => entry.type === 'episode_end')).toMatchObject({ reason: 'button', turns: 1 });
  });

  it('runs offscreen time between episodes: arrivals apply, wakes do not', async () => {
    const offscreen = parseSceneFile(JSON.stringify({ ...scene, minds: {}, schedule: [{ at: '09:30', arrive: 'b', to: 'hall', wake: ['b'] }, { at: '10:00', open: 'hall', with: ['a'], wake: ['a'], episode: 'Hall' }],
      cast: { a: { ...scene.cast.a, mind: undefined, memories: [], chance: { spontaneous: 0, on_silence: 0 } }, b: { ...scene.cast.b, start: undefined, chance: { spontaneous: 0, on_silence: 0 }, needs: {} } } }));
    const { records } = await run(scriptedPort(spec => spec.id === 'director' ? '{"end":true}' : 'nods'), { source: offscreen });
    const characters = records.filter(entry => entry.type === 'turn' && entry.role === 'character');
    expect(characters).toEqual([expect.objectContaining({ member: 'a', episode: 0, clock: '2025-01-01 10:00:00', present: ['b'] })]);
  });

  it('passes other failures through', async () => {
    const port: SceneAgentPort = { start: () => Promise.resolve({ wake: () => Promise.reject(new Error('boom')), stop: () => Promise.resolve() }) };
    await expect(run(port)).rejects.toThrow('boom');
  });
});
