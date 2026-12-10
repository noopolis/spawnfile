import type { SceneRecord } from './harness.js';
import { NO_TOKENS, type SceneAgent, type SceneAgentPort, type SceneAgentSpec, type SceneWake } from './ports.js';

type TurnRecord = Extract<SceneRecord, { type: 'turn' }>;

/** The ordered cue sequence a run produced: who acted and why. */
export const cueSequence = (records: readonly SceneRecord[]): string[] =>
  records.flatMap(record => record.type === 'cue' ? [`${record.source}:${record.member ?? '-'}`] : []);

/**
 * Answers every wake from a recorded run instead of a model: same replies in the
 * same order per agent, and the same world actions sent through the world's own
 * protocol. A run replayed this way must reproduce its cue sequence exactly.
 */
export class RecordedReplayPort implements SceneAgentPort {
  private readonly queues = new Map<string, TurnRecord[]>();

  constructor(records: readonly SceneRecord[], private readonly fetchWorld: typeof fetch = fetch) {
    for (const record of records) {
      if (record.type !== 'turn') continue;
      const queue = this.queues.get(record.agent) ?? [];
      queue.push(record);
      this.queues.set(record.agent, queue);
    }
  }

  start(spec: SceneAgentSpec): Promise<SceneAgent> {
    const queue = this.queues.get(spec.id) ?? [];
    const fetchWorld = this.fetchWorld;
    return Promise.resolve({
      async wake(event: SceneWake) {
        const recorded = queue.shift();
        if (recorded === undefined) return { ok: false, text: '', error: `replay has no more turns for ${spec.id}`, tokens: NO_TOKENS, durationMs: 0 };
        if (spec.world !== undefined && event.transportText !== undefined) {
          const token = (JSON.parse(event.transportText) as { decision_token: string }).decision_token;
          for (const act of recorded.acts ?? []) {
            await fetchWorld(`${spec.world.url}/act`, {
              method: 'POST',
              headers: { authorization: `Bearer ${spec.world.token}`, 'content-type': 'application/json' },
              body: JSON.stringify({ decision_token: token, request_id: `replay-${event.id}`, affordance: act.affordance, target: act.target, input: act.input })
            });
          }
        }
        return { ok: recorded.ok, text: recorded.text, ...(recorded.error === undefined ? {} : { error: recorded.error }), tokens: NO_TOKENS, durationMs: 0 };
      },
      stop: () => Promise.resolve()
    });
  }
}
