import type { BrowserOrganizationLimits } from "./limits.js";
import type { BrowserAgentAction } from "./policy.js";

/** One Simfile `world.act` contract, ready for `simfile run --acts` or `RuntimeOptions.worldActs`. */
export interface BrowserWorldAct {
  at_tick: number;
  act_id: string;
  action: "variable:set";
  variable: string;
  value: number;
  /** The agent id, which the Simfile variable must name under `fed_by`. */
  actor: string;
  /** `agent:<agent id>`, the Spawnfile agent principal. */
  principal_id: string;
}

export type BrowserRoomWritePolicy = "members" | "operators" | "registered_agents";

export type BrowserMessageDenialReason =
  | "duplicate"
  | "invalid_message"
  | "not_attached"
  | "not_member"
  | "not_registered"
  | "operators_only"
  | "transport_full"
  | "unknown_account"
  | "unknown_room";

export interface BrowserMessageInput {
  id: string;
  network: string;
  room: string;
  from: string;
  text: string;
  at_tick: number;
}

export interface BrowserDeliveredMessage extends BrowserMessageInput {
  status: "delivered";
  /** 1-based delivery order within the current loop. */
  seq: number;
}

export interface BrowserDeniedMessage extends BrowserMessageInput {
  status: "denied";
  reason: BrowserMessageDenialReason;
}

export type BrowserMessageResult = BrowserDeliveredMessage | BrowserDeniedMessage;

export interface BrowserReadQuery {
  network?: string;
  room?: string;
  /** Return only messages delivered after this sequence number. */
  after_seq?: number;
}

export type BrowserReadResult =
  | { status: "ok"; account: string; messages: readonly BrowserDeliveredMessage[] }
  | { status: "denied"; account: string; reason: "not_reader" | "unknown_account" | "unknown_room" };

/** A decision the host must answer before the clock leaves this tick. */
export interface BrowserMindWake {
  decision_id: string;
  agent: string;
  tick: number;
  reason: "scheduled" | "variable" | "message";
}

export interface BrowserStepResult {
  actions: BrowserWorldAct[];
  messages: BrowserMessageResult[];
  /** Mind decisions due on this tick. Empty when every decision is scripted or weighted. */
  wakes: BrowserMindWake[];
}

export interface BrowserTeamMember {
  id: string;
  kind: "agent" | "team";
  /** Root-relative source directory; inline agents use `<team>#<id>`. */
  source: string;
}

export interface BrowserTeam {
  source: string;
  name: string;
  mode: "hierarchical" | "swarm";
  lead?: string;
  members: readonly BrowserTeamMember[];
  /** Concrete agents that speak for this team in a parent context. */
  representatives: readonly string[];
}

export interface BrowserAgentMembership {
  team: string;
  teamName: string;
  slot: string;
}

export interface BrowserRoomBinding {
  network: string;
  room: string;
  /** `declared` comes from `surfaces.moltnet`; `representative` from a child team listed in a parent room. */
  via: "declared" | "representative";
  wake?: "all" | "mentions" | "never" | "thread_only";
}

export interface BrowserToolGrant {
  server: string;
  transport: "sse" | "stdio" | "streamable_http";
  /** The declared tool allowlist, or `all` when the server declares none. */
  tools: readonly string[] | "all";
}

export interface BrowserAgent {
  id: string;
  name: string;
  source: string;
  principal_id: string;
  memberships: readonly BrowserAgentMembership[];
  /** The declared runtime (harness) binding, preserved with credential-shaped values masked. */
  runtime: { name: string; options?: Record<string, unknown> };
  /** The declared execution block (model, sandbox), preserved the same way. */
  execution?: Record<string, unknown>;
  tools: readonly BrowserToolGrant[];
  rooms: readonly BrowserRoomBinding[];
  /** Refs of the memory banks this agent can access, in byte order. */
  memoryBanks: readonly string[];
}

export interface BrowserRoom {
  network: string;
  room: string;
  name?: string;
  visibility?: "private" | "public";
  write_policy: BrowserRoomWritePolicy;
  /** Team sources that declare this room. */
  declared_by: readonly string[];
  /** Concrete agent members after child teams expand to their representatives. */
  members: readonly string[];
  /** Members holding a room binding. They are the accounts that can read. */
  readers: readonly string[];
  /** Agents the declared grants allow to send. */
  writers: readonly string[];
  /** Declared members that are not agents of this organization (paired remote members). */
  external_members: readonly string[];
}

/** Access facts of one declared memory bank. Store kind, path, volume and secrets are never exposed. */
export interface BrowserMemoryBank {
  /** Unique in the organization: the bank id, or `<ownerKind>:<ownerId>/<id>` when several banks share that id. */
  ref: string;
  /** The declared bank id, unique only within its owner. */
  id: string;
  ownerKind: "agent" | "team";
  /** The agent id, or the team's root-relative source. */
  ownerId: string;
  /** `agent` for the owner alone, `team` for every direct slot, `members` when `access.members` restricts it. */
  scope: "agent" | "members" | "team";
  /** Concrete agents with access after child teams expand to their representatives. */
  members: readonly string[];
  persistenceMode: "durable" | "ephemeral";
}

export interface BrowserOrganizationInspection {
  name: string;
  teams: readonly BrowserTeam[];
  agents: readonly BrowserAgent[];
  rooms: readonly BrowserRoom[];
  memoryBanks: readonly BrowserMemoryBank[];
  policy: { present: boolean; decisions: number };
  limits: BrowserOrganizationLimits;
}

export interface BrowserOrganizationOptions {
  /** Directory of the linked team inside the supplied file tree. */
  root?: string;
  /** Seeds every weighted decision. The same files and seed always give the same run. */
  seed: string;
}

export interface BrowserOrganization {
  readonly agentIds: readonly string[];
  /** Evaluates the decisions scheduled for `tick`. World acts are returned, never applied. */
  step(tick: number, publicVariables?: Readonly<Record<string, number>>): BrowserStepResult;
  /**
   * Answers one pending mind wake. `atTick` must be the wake's tick.
   * The clock must not advance while a wake is pending.
   */
  resolve(decisionId: string, actions: readonly BrowserAgentAction[], atTick: number): BrowserStepResult;
  /** Sends one message as an agent account through the same room grants. */
  send(message: BrowserMessageInput): BrowserMessageResult;
  /** Reads the delivered messages one account can see. */
  read(account: string, query?: BrowserReadQuery): BrowserReadResult;
  /**
   * Whether an agent may read or write a memory bank, named by its `ref`.
   * Unknown agents, unknown banks and ids shared by several banks are denied.
   */
  canAccessMemory(agentId: string, bankRef: string): boolean;
  /** Clears messages and message ids so a new loop starts clean. */
  reset(): void;
  inspect(): BrowserOrganizationInspection;
}
