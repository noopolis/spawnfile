import { SpawnfileError } from "../shared/errors.js";

import { resolveRuntimeGrant, resolveToolGrants } from "./grants.js";
import { BROWSER_ORGANIZATION_LIMITS, POLICY_FILE_PATH } from "./limits.js";
import { compareText, normalizeFileKey } from "./paths.js";
import { type BrowserAgentDecision, chooseAction, parseBrowserAgentPolicy } from "./policy.js";
import { displaySource, resolveOrganizationGraph, resolveRepresentatives } from "./resolveOrganization.js";
import { resolveRooms } from "./rooms.js";
import { createRoomTransport } from "./transport.js";
import type {
  BrowserAgent,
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
  const agentIds = [...graph.agents.keys()];

  const agents = [...graph.agents.values()].map((agent): BrowserAgent => ({
    ...resolveRuntimeGrant(agent),
    id: agent.id,
    memberships: agent.memberships
      .map((membership) => ({ slot: membership.slot, team: displaySource(membership.teamSource), teamName: membership.teamName }))
      .sort((left, right) => compareText(left.team, right.team)),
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
    name: (graph.teams.get(graph.rootSource) as { manifest: { name: string } }).manifest.name,
    policy: { decisions: decisions.length, present: policySource !== undefined },
    rooms,
    teams
  });
  const transport = createRoomTransport(rooms, agentIds);

  const step = (tick: number, publicVariables: Readonly<Record<string, number>> = {}): BrowserStepResult => {
    if (!Number.isInteger(tick) || tick < 0) fail(`tick must be a non-negative integer: ${String(tick)}`);
    const result: BrowserStepResult = { actions: [], messages: [] };
    for (const decision of decisionsByTick.get(tick) ?? []) {
      const guard = decision.when;
      if (guard && "variable" in guard) {
        const reading = publicVariables[guard.variable];
        if (typeof reading !== "number" || !Number.isFinite(reading) || reading <= guard.above) continue;
      }
      if (guard && "message" in guard) {
        const { network, room, from } = guard.message;
        const inbox = transport.read(decision.agent, { network, room });
        if (inbox.status !== "ok" || !inbox.messages.some(m => m.at_tick < tick && (!from || m.from === from))) continue;
      }
      const action = chooseAction(decision, seed);
      const id = `${BROWSER_DECISION_ID_PREFIX}${decision.id}`;
      if (action.type === "set") {
        result.actions.push({
          act_id: id,
          action: "variable:set",
          actor: decision.agent,
          at_tick: tick,
          principal_id: `agent:${decision.agent}`,
          value: action.value,
          variable: action.variable
        });
      } else if (action.type === "say") {
        result.messages.push(transport.send({
          at_tick: tick, from: decision.agent, id, network: action.network, room: action.room, text: action.text
        }));
      }
    }
    return result;
  };

  return Object.freeze({
    agentIds: Object.freeze(agentIds),
    inspect: () => inspection,
    read: transport.read,
    reset: transport.reset,
    send: transport.send,
    step
  });
};
