import { SpawnfileError } from "../shared/errors.js";

import { resolveRuntimeGrant, resolveToolGrants } from "./grants.js";
import { BROWSER_ORGANIZATION_LIMITS, POLICY_FILE_PATH, SIMFILE_IDENTIFIER_PATTERN_SOURCE } from "./limits.js";
import { resolveMemory } from "./memory.js";
import { compareText, normalizeFileKey } from "./paths.js";
import { type BrowserAgentAction, type BrowserAgentDecision, chooseAction, isMindDecision, parseBrowserAgentPolicy } from "./policy.js";
import { displaySource, resolveOrganizationGraph, resolveRepresentatives } from "./resolveOrganization.js";
import { resolveRooms } from "./rooms.js";
import { createRoomTransport } from "./transport.js";
import type {
  BrowserAgent,
  BrowserMindWake,
  BrowserOrganization,
  BrowserOrganizationInspection,
  BrowserOrganizationOptions,
  BrowserStepResult,
  BrowserTeam
} from "./types.js";

/** Prefix of every act and message id minted from a policy decision. */
export const BROWSER_DECISION_ID_PREFIX = "browser-agent:";

const fail = (message: string): never => {
  throw new SpawnfileError("validation_error", message);
};
const fedByActor = new RegExp(SIMFILE_IDENTIFIER_PATTERN_SOURCE, "u");

const normalizeFiles = (files: Record<string, string>): Map<string, string> => {
  if (typeof files !== "object" || files === null || Array.isArray(files)) {
    fail("files must be a map of exported file paths to text");
  }
  const entries = Object.entries(files);
  if (entries.length > BROWSER_ORGANIZATION_LIMITS.maxFiles) {
    fail(`The export has ${entries.length} files; the limit is ${BROWSER_ORGANIZATION_LIMITS.maxFiles}`);
  }
  const normalized = new Map<string, string>();
  for (const [key, text] of entries) {
    if (typeof text !== "string") fail(`Exported file ${key} must be text`);
    const path = normalizeFileKey(key);
    if (normalized.has(path)) fail(`Exported file ${path} is supplied twice`);
    normalized.set(path, text);
  }
  return normalized;
};

const deepFreeze = <T>(value: T): T => {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
};

/**
 * Resolves an exported Spawnfile tree into a model-free browser organization.
 * It reads only the supplied text: no file system, network, MCP or model call.
 */
export const createBrowserOrganization = (
  files: Record<string, string>,
  options: BrowserOrganizationOptions
): BrowserOrganization => {
  const seed = options?.seed;
  if (typeof seed !== "string" || seed.length === 0) fail("options.seed must be a non-empty string");

  const fileMap = normalizeFiles(files);
  const root = options.root ? normalizeFileKey(options.root) : "";
  const graph = resolveOrganizationGraph(fileMap, root);
  const { bindings, rooms } = resolveRooms(graph);
  const memory = resolveMemory(graph);
  const agentIds = [...graph.agents.keys()];

  const agents = [...graph.agents.values()].map((agent): BrowserAgent => ({
    ...resolveRuntimeGrant(agent),
    id: agent.id,
    memberships: agent.memberships
      .map((membership) => ({ slot: membership.slot, team: displaySource(membership.teamSource), teamName: membership.teamName }))
      .sort((left, right) => compareText(left.team, right.team)),
    memoryBanks: memory.access.get(agent.id) ?? [],
    name: agent.manifest.name,
    principal_id: `agent:${agent.id}`,
    rooms: bindings.get(agent.id) ?? [],
    source: agent.source,
    tools: resolveToolGrants(graph, agent)
  }));
  const teams = [...graph.teams.values()]
    .sort((left, right) => compareText(left.source, right.source))
    .map((team): BrowserTeam => ({
      ...(team.manifest.lead ? { lead: team.manifest.lead } : {}),
      members: team.members.map((member) => ({ ...member, source: displaySource(member.source) })),
      mode: team.manifest.mode,
      name: team.manifest.name,
      representatives: resolveRepresentatives(graph, team),
      source: displaySource(team.source)
    }));

  const policySource = fileMap.get(POLICY_FILE_PATH);
  const decisions = policySource === undefined ? [] : parseBrowserAgentPolicy(policySource, agentIds).decisions;
  const decisionsByTick = new Map<number, BrowserAgentDecision[]>();
  for (const decision of decisions) {
    decisionsByTick.set(decision.tick, [...(decisionsByTick.get(decision.tick) ?? []), decision]);
  }

  const inspection: BrowserOrganizationInspection = deepFreeze({
    agents,
    limits: BROWSER_ORGANIZATION_LIMITS,
    memoryBanks: memory.banks,
    name: (graph.teams.get(graph.rootSource) as { manifest: { name: string } }).manifest.name,
    policy: { decisions: decisions.length, present: policySource !== undefined },
    rooms,
    teams
  });
  const transport = createRoomTransport(rooms, agentIds);
  const pending = new Map<string, { agent: string; tick: number }>();
  const answered = new Set<string>();

  const wakeReason = (decision: BrowserAgentDecision): BrowserMindWake["reason"] => {
    if (!decision.when) return "scheduled";
    return "variable" in decision.when ? "variable" : "message";
  };
  const due = (decision: BrowserAgentDecision, tick: number, publicVariables: Readonly<Record<string, number>>): boolean => {
    const guard = decision.when;
    if (guard && "variable" in guard) {
      const reading = publicVariables[guard.variable];
      if (typeof reading !== "number" || !Number.isFinite(reading) || reading <= guard.above) return false;
    }
    if (guard && "message" in guard) {
      const { network, room, from } = guard.message;
      const inbox = transport.read(decision.agent, { network, room });
      if (inbox.status !== "ok" || !inbox.messages.some((message) => message.at_tick < tick && (!from || message.from === from))) return false;
    }
    return true;
  };
  const apply = (agent: string, decisionId: string, action: BrowserAgentAction, atTick: number, index: number, result: BrowserStepResult): void => {
    const id = `${BROWSER_DECISION_ID_PREFIX}${decisionId}${index === 0 ? "" : `:${index}`}`;
    if (action.type === "set") {
      if (!fedByActor.test(agent)) fail(`decision ${decisionId} sets a variable, but agent ${agent} is not a valid Simfile fed_by actor id`);
      result.actions.push({
        act_id: id, action: "variable:set", actor: agent, at_tick: atTick,
        principal_id: `agent:${agent}`, value: action.value, variable: action.variable
      });
    } else if (action.type === "say") {
      result.messages.push(transport.send({
        at_tick: atTick, from: agent, id, network: action.network, room: action.room, text: action.text
      }));
    }
  };
  const assertTick = (tick: number): void => {
    if (!Number.isInteger(tick) || tick < 0) fail(`tick must be a non-negative integer: ${String(tick)}`);
    for (const wake of pending.values()) {
      if (wake.tick !== tick) fail(`resolve mind decision before leaving tick ${wake.tick}`);
    }
  };

  const step = (tick: number, publicVariables: Readonly<Record<string, number>> = {}): BrowserStepResult => {
    assertTick(tick);
    const result: BrowserStepResult = { actions: [], messages: [], wakes: [] };
    for (const decision of decisionsByTick.get(tick) ?? []) {
      if (!due(decision, tick, publicVariables)) continue;
      if (isMindDecision(decision)) {
        if (answered.has(decision.id)) continue;
        if (!pending.has(decision.id)) pending.set(decision.id, { agent: decision.agent, tick });
        result.wakes.push({ decision_id: decision.id, agent: decision.agent, tick, reason: wakeReason(decision) });
        continue;
      }
      apply(decision.agent, decision.id, chooseAction(decision, seed), tick, 0, result);
    }
    return result;
  };

  const resolve = (decisionId: string, actions: readonly BrowserAgentAction[], atTick: number): BrowserStepResult => {
    const wake = pending.get(decisionId);
    if (wake === undefined) return fail(`unknown or already resolved mind decision ${decisionId}`);
    if (!Number.isInteger(atTick) || atTick !== wake.tick) return fail(`at_tick must be ${wake.tick} for decision ${decisionId}`);
    pending.delete(decisionId);
    answered.add(decisionId);
    const result: BrowserStepResult = { actions: [], messages: [], wakes: [] };
    actions.forEach((action, index) => apply(wake.agent, decisionId, action, atTick, index, result));
    return result;
  };

  return Object.freeze({
    agentIds: Object.freeze(agentIds),
    canAccessMemory: (agentId: string, bankRef: string) => memory.access.get(agentId)?.includes(bankRef) ?? false,
    inspect: () => inspection,
    read: transport.read,
    reset: () => { pending.clear(); answered.clear(); transport.reset(); },
    resolve,
    send: transport.send,
    step
  });
};
