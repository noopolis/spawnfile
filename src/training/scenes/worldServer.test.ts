import { afterEach, describe, expect, it } from 'vitest';

import { parseSceneFile } from './language.js';
import { SceneWorld } from './world.js';
import { SceneWorldServer, WORLD_NUDGE_VERSION } from './worldServer.js';

const scene = parseSceneFile(`
scene: tiny
setting: { city: Berlin, area: Mitte, place: a room }
premise: A room.
clock: { start: "2025-01-01 09:00" }
director: { model: opus }
judge: { model: opus }
places: { room: {}, hall: {} }
cast:
  a: { model: sonnet, persona: First., start: room }
  b: { model: sonnet, persona: Second., start: room }
schedule:
  - { at: "09:00", wake: [a] }
`);

let server: SceneWorldServer | undefined;
afterEach(async () => { await server?.stop(); server = undefined; });

const call = async (operation: string, body: unknown, token = server!.token): Promise<{ status: number; body: Record<string, unknown> }> => {
  const response = await fetch(`${server!.url}/${operation}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
};

describe('scene world server', () => {
  it('serves the world protocol for one decision token per wake', async () => {
    server = new SceneWorldServer(new SceneWorld(scene, 0), 'run-1');
    await server.start();
    const nudge = JSON.parse(server.nudge('a', 'wake-1')) as Record<string, unknown>;
    expect(nudge).toMatchObject({ run_id: 'run-1', tick: 540, version: WORLD_NUDGE_VERSION });
    const decision_token = nudge.decision_token as string;
    expect((await call('status', { decision_token })).body).toEqual({ decision_id: 'decision-wake-1', tick: 540, clock: '2025-01-01 09:00', place: 'room' });
    expect((await call('capabilities', { decision_token })).body).toMatchObject({ tool_layer: 'scene.verbs.v1', senses: ['listen'] });
    expect(((await call('affordances', { decision_token })).body.affordances as unknown[]).length).toBe(7);
    expect((await call('observe', { decision_token, sense: 'listen' })).body).toMatchObject({ sense: 'listen', place: 'room' });
    expect((await call('observe', { decision_token, sense: 'taste' })).body).toMatchObject({ reason: 'sense_not_granted' });
    expect((await call('act', { decision_token, affordance: 'move', target: 'hall', input: { why: 'air' } })).body).toMatchObject({ disposition: 'queued', decision_id: 'decision-wake-1' });
    expect((await call('act', { decision_token, affordance: 7 })).body).toMatchObject({ reason: 'affordance_not_granted' });
    expect(server.acts.map(act => [act.affordance, act.target, act.input ?? null])).toEqual([['move', 'hall', { why: 'air' }], ['', '', null]]);
    expect(((await call('ledger', { decision_token })).body.results as unknown[]).length).toBe(2);
    server.setWorld(new SceneWorld(scene, 1));
    expect((await call('status', { decision_token })).body).toMatchObject({ place: 'room' });
  });

  it('refuses unknown operations, bad tokens and malformed bodies', async () => {
    server = new SceneWorldServer(new SceneWorld(scene, 0), 'run-1');
    await server.start();
    expect((await call('claim', {})).status).toBe(404);
    expect((await call('status', {}, 'wrong')).status).toBe(401);
    expect((await call('status', '{not json')).status).toBe(400);
    expect((await call('status', { decision_token: 'unknown' })).status).toBe(403);
    expect((await fetch(`${server.url}/status`)).status).toBe(404);
  });

  it('stops cleanly even when never started', async () => {
    await new SceneWorldServer(new SceneWorld(scene, 0), 'run-1').stop();
  });
});
