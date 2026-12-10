import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { sceneVerbs, type ActOutcome, type SceneToolLayer } from './tools.js';
import type { SceneWorld } from './world.js';

export const WORLD_NUDGE_VERSION = 'simfile.world-nudge.v1';
const OPERATIONS = new Set(['claim', 'status', 'capabilities', 'observe', 'affordances', 'act', 'ledger']);
const MAX_BODY = 64 * 1024;

export interface WorldActRecord { readonly member: string; readonly decision_id: string; readonly affordance: string; readonly target: string; readonly input?: unknown; readonly outcome: ActOutcome }
interface Decision { readonly member: string; readonly decisionId: string; readonly tick: number }

const readBody = async (request: IncomingMessage): Promise<unknown> => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).byteLength;
    if (size > MAX_BODY) throw new Error('body too large');
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
};

/**
 * A loopback world double speaking the same `/v1/world/<operation>` protocol a
 * Simfile world serves, so agents use their real world tools and Daimon records
 * real world trajectories. One decision token is minted per wake.
 */
export class SceneWorldServer {
  private readonly bearers = new Map<string, string>();
  readonly acts: WorldActRecord[] = [];
  private readonly decisions = new Map<string, Decision>();
  private server: Server | undefined;
  private port = 0;

  constructor(private world: SceneWorld, private readonly runId: string, readonly tools: SceneToolLayer = sceneVerbs) {}

  get url(): string { return `http://127.0.0.1:${this.port}/v1/world`; }

  /** One bearer per agent, so a claim knows whose wake it binds. */
  tokenFor(member: string): string {
    for (const [token, owner] of this.bearers) if (owner === member) return token;
    const token = randomBytes(24).toString('base64url');
    this.bearers.set(token, member);
    return token;
  }

  binding(member: string): { url: string; token: string } { return { url: this.url, token: this.tokenFor(member) }; }
  setWorld(world: SceneWorld): void { this.world = world; }

  /** The nudge envelope a wake carries as its transport text, binding this turn to the world. */
  nudge(member: string, wakeId: string): string {
    const decisionToken = randomBytes(24).toString('base64url');
    this.decisions.set(decisionToken, { member, decisionId: `decision-${wakeId}`, tick: this.world.second });
    return JSON.stringify({ decision_token: decisionToken, run_id: this.runId, tick: this.world.second, version: WORLD_NUDGE_VERSION });
  }

  async start(): Promise<void> {
    this.server = createServer((request, response) => {
      void this.handle(request).then(({ status, body }) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(body));
      });
    });
    await new Promise<void>(resolve => this.server!.listen(0, '127.0.0.1', resolve));
    this.port = (this.server.address() as AddressInfo).port;
  }

  async stop(): Promise<void> {
    if (this.server === undefined) return;
    await new Promise<void>(resolve => this.server!.close(() => resolve()));
    this.server = undefined;
  }

  private async handle(request: IncomingMessage): Promise<{ status: number; body: unknown }> {
    const operation = /^\/v1\/world\/([a-z]+)$/u.exec(request.url ?? '')?.[1];
    if (request.method !== 'POST' || operation === undefined || !OPERATIONS.has(operation)) return { status: 404, body: { error: 'not_found' } };
    const member = this.bearers.get((request.headers.authorization ?? '').replace(/^Bearer /u, ''));
    if (member === undefined) return { status: 401, body: { error: 'unauthorized' } };
    let body: Record<string, unknown>;
    try { body = await readBody(request) as Record<string, unknown>; } catch { return { status: 400, body: { error: 'request_malformed' } }; }
    if (operation === 'claim') return this.claim(member, body);
    const decision = typeof body.decision_token === 'string' ? this.decisions.get(body.decision_token) : undefined;
    if (decision === undefined || decision.member !== member) return { status: 403, body: { error: 'decision_token_invalid' } };
    return { status: 200, body: this.answer(operation, decision, body) };
  }

  /** Binds an organization-owned wake (no nudge) to this world: one decision token for that wake. */
  private claim(member: string, body: Record<string, unknown>): { status: number; body: unknown } {
    const wakeId = body.wake_id;
    if (typeof body.request_id !== 'string' || typeof wakeId !== 'string' || wakeId === '') return { status: 400, body: { error: 'request_malformed' } };
    const decisionToken = randomBytes(24).toString('base64url');
    const decisionId = `decision-${wakeId}`;
    this.decisions.set(decisionToken, { member, decisionId, tick: this.world.second });
    return { status: 200, body: { decision_id: decisionId, decision_token: decisionToken, issued_at_tick: this.world.second, valid_through_tick: this.world.second + 3600 } };
  }

  private answer(operation: string, decision: Decision, body: Record<string, unknown>): unknown {
    const { member } = decision;
    const place = this.world.placeOf(member);
    if (operation === 'status') {
      return { decision_id: decision.decisionId, tick: this.world.second, clock: this.world.clock, place: place ?? null };
    }
    if (operation === 'capabilities') return { tool_layer: this.tools.id, senses: this.tools.senses, affordances: this.tools.verbs };
    if (operation === 'affordances') return { affordances: this.tools.affordances(this.world, member) };
    if (operation === 'observe') {
      const seen = this.tools.observe(this.world, member, typeof body.sense === 'string' ? body.sense : '');
      return seen ?? { disposition: 'rejected_at_ingress', code: 'world_action_denied', reason: 'sense_not_granted' };
    }
    if (operation === 'act') {
      const affordance = typeof body.affordance === 'string' ? body.affordance : '';
      const target = typeof body.target === 'string' ? body.target : '';
      const outcome = this.tools.act(this.world, member, affordance, target, body.input);
      this.acts.push({ member, decision_id: decision.decisionId, affordance, target, ...(body.input === undefined ? {} : { input: body.input }), outcome });
      return { ...outcome, decision_id: decision.decisionId };
    }
    return { results: this.acts.filter(item => item.member === member).slice(-20).map(item => ({ affordance: item.affordance, target: item.target, ...item.outcome })) };
  }
}
