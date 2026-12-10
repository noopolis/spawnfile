import { describe, expect, it } from 'vitest';

import type { SceneRecord } from './harness.js';
import { cueSequence, RecordedReplayPort } from './replay.js';

const turn = (agent: string, text: string, patch: Partial<Extract<SceneRecord, { type: 'turn' }>> = {}): SceneRecord => ({ type: 'turn', episode: 0, day: 0, role: 'character', member: agent, agent, wake_id: 'w', ok: true, text, wake_text: '', tokens: { input: 1, output: 1, cached: 0 }, clock: '', ...patch });

describe('recorded replay', () => {
  it('lists cues in order', () => {
    expect(cueSequence([{ type: 'cue', episode: 0, source: 'director', member: 'a', problems: [] }, turn('a', 'x'), { type: 'cue', episode: 0, source: 'silence', member: null, problems: [] }]))
      .toEqual(['director:a', 'silence:-']);
  });

  it('answers each agent with its recorded turns and re-sends its world acts', async () => {
    const sent: unknown[] = [];
    const fetchWorld = ((url: string, init: RequestInit) => { sent.push([url, JSON.parse(init.body as string)]); return Promise.resolve(new Response('{}')); }) as typeof fetch;
    const replay = new RecordedReplayPort([turn('a', 'one', { acts: [{ affordance: 'wait', target: 'self' }] }), turn('a', 'two', { ok: false, error: 'bad' }), { type: 'stopped', reason: 'r', tokens: 1 }], fetchWorld);
    const agent = await replay.start({ id: 'a', name: 'a', instructions: '', model: 'm', role: 'character', world: { url: 'http://w/v1/world', token: 't' } });
    expect(await agent.wake({ id: 'w1', kind: 'message', text: '', transportText: JSON.stringify({ decision_token: 'd' }) })).toMatchObject({ ok: true, text: 'one' });
    expect(sent).toEqual([['http://w/v1/world/act', { decision_token: 'd', request_id: 'replay-w1', affordance: 'wait', target: 'self' }]]);
    expect(await agent.wake({ id: 'w2', kind: 'manual', text: '' })).toMatchObject({ ok: false, error: 'bad' });
    expect(await agent.wake({ id: 'w3', kind: 'manual', text: '' })).toMatchObject({ ok: false, error: 'replay has no more turns for a' });
    await agent.stop();
    const other = await replay.start({ id: 'b', name: 'b', instructions: '', model: 'm', role: 'judge' });
    expect((await other.wake({ id: 'w4', kind: 'manual', text: '' })).ok).toBe(false);
  });
});
