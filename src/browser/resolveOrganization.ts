import { materializeInlineAgentManifest } from "../manifest/inlineAgentMember.js";
import { parseManifest } from "../manifest/parseManifest.js";
import {
  type AgentManifest,
  type Manifest,
  type TeamManifest,
  isReferencedMember,
  isTeamManifest
} from "../manifest/schemas.js";
import { SpawnfileError } from "../shared/errors.js";

import { BROWSER_ORGANIZATION_LIMITS, ROOT_MANIFEST_PATH } from "./limits.js";
import { compareText, manifestPathIn, resolveRef } from "./paths.js";

export interface GraphMembership {
  teamSource: string;
  teamName: string;
  slot: string;
}

export interface GraphAgent {
  /** Canonical identity: the direct member slot id, which is also the Moltnet member id. */
  id: string;
  source: string;
  manifest: AgentManifest;
  memberships: GraphMembership[];
}

export interface GraphTeamMember {
  id: string;
  kind: "agent" | "team";
  source: string;
}

export interface GraphTeam {
  source: string;
  manifest: TeamManifest;
  members: GraphTeamMember[];
}

export interface OrganizationGraph {
  rootSource: string;
  teams: ReadonlyMap<string, GraphTeam>;
  /** Keyed by agent id, in byte order. */
  agents: ReadonlyMap<string, GraphAgent>;
}

const fail = (message: string): never => {
  throw new SpawnfileError("validation_error", message);
};

/** The root directory is the empty string internally and `.` in messages and inspection. */
export const displaySource = (source: string): string => (source === "" ? "." : source);

const validateTeam = (manifest: TeamManifest, source: string): void => {
  const label = `Team ${manifest.name} (${displaySource(source)})`;
  const slots = manifest.members.map((member) => member.id);
  const duplicate = slots.find((slot, index) => slots.indexOf(slot) !== index);
  if (duplicate !== undefined) fail(`${label} declares duplicate member id: ${duplicate}`);
  if (manifest.lead && !slots.includes(manifest.lead)) {
    fail(`${label} lead references unknown member ${manifest.lead}`);
  }
  for (const slot of manifest.external ?? []) {
    if (!slots.includes(slot)) fail(`${label} external references unknown member ${slot}`);
  }
  if (manifest.external_participants) {
    fail(`${label} declares external_participants, which the browser organization does not support`);
  }
};

/**
 * Walks the exported manifest graph from the root `Spawnfile`.
 * Agents are keyed by canonical source, so one agent referenced by several
 * teams resolves to a single identity with several memberships.
 */
export const resolveOrganizationGraph = (files: ReadonlyMap<string, string>, rootSource = ""): OrganizationGraph => {
  const parsed = new Map<string, Manifest>();
  const load = (directory: string, owner: string): Manifest => {
    const manifestPath = manifestPathIn(directory);
    const cached = parsed.get(manifestPath);
    if (cached) return cached;
    const source = files.get(manifestPath);
    if (source === undefined) return fail(`${owner} references missing manifest ${manifestPath}`);
    const manifest = parseManifest(source, manifestPath);
    parsed.set(manifestPath, manifest);
    return manifest;
  };

  const teams = new Map<string, GraphTeam>();
  const agentsBySource = new Map<string, GraphAgent>();
  const addAgent = (source: string, manifest: AgentManifest, membership: GraphMembership): void => {
    if (!manifest.runtime) fail(`Agent ${manifest.name} (${source}) must declare runtime`);
    const existing = agentsBySource.get(source);
    if (!existing) {
      agentsBySource.set(source, { id: membership.slot, manifest, memberships: [membership], source });
      return;
    }
    if (existing.id !== membership.slot) {
      fail(`Agent ${source} fills different member slots (${existing.id}, ${membership.slot}); the browser organization needs one id per agent`);
    }
    existing.memberships.push(membership);
  };

  const visitTeam = (source: string, manifest: TeamManifest, stack: readonly string[]): void => {
    if (stack.includes(source)) {
      fail(`Cycle detected while visiting ${[...stack, source].map(displaySource).join(" -> ")}`);
    }
    if (teams.has(source)) return;
    if (stack.length >= BROWSER_ORGANIZATION_LIMITS.maxTeamDepth) {
      fail(`Team nesting exceeds ${BROWSER_ORGANIZATION_LIMITS.maxTeamDepth} levels at ${displaySource(source)}`);
    }
    validateTeam(manifest, source);
    const team: GraphTeam = { manifest, members: [], source };
    teams.set(source, team);
    const membershipFor = (slot: string): GraphMembership => ({ slot, teamName: manifest.name, teamSource: source });
    for (const member of manifest.members) {
      if (!isReferencedMember(member)) {
        const inlineSource = `${displaySource(source)}#${member.id}`;
        addAgent(inlineSource, materializeInlineAgentManifest(manifest, member), membershipFor(member.id));
        team.members.push({ id: member.id, kind: "agent", source: inlineSource });
        continue;
      }
      const owner = `Team ${manifest.name} member ${member.id}`;
      const target = resolveRef(source, member.ref, owner);
      const child = load(target, owner);
      if (isTeamManifest(child)) {
        visitTeam(target, child, [...stack, source]);
        team.members.push({ id: member.id, kind: "team", source: target });
        continue;
      }
      addAgent(target, child, membershipFor(member.id));
      team.members.push({ id: member.id, kind: "agent", source: target });
    }
  };

  const root = load(rootSource, "The export");
  if (!isTeamManifest(root)) {
    return fail(`The root ${ROOT_MANIFEST_PATH} must be kind: team for a browser organization`);
  }
  visitTeam(rootSource, root, []);

  const agents = new Map<string, GraphAgent>();
  for (const agent of [...agentsBySource.values()].sort((left, right) => compareText(left.id, right.id))) {
    const previous = agents.get(agent.id);
    if (previous) {
      fail(`Member id ${agent.id} is declared by different agents: ${previous.source}; ${agent.source}`);
    }
    agents.set(agent.id, agent);
  }
  if (agents.size > BROWSER_ORGANIZATION_LIMITS.maxAgents) {
    fail(`The organization has ${agents.size} agents; the limit is ${BROWSER_ORGANIZATION_LIMITS.maxAgents}`);
  }
  return { agents, rootSource, teams };
};

/**
 * Resolves the agents that speak for a team in a parent context:
 * declared `external`, else the hierarchical `lead`, else every swarm member.
 * Nested teams resolve recursively and never expose arbitrary descendants.
 */
export const resolveRepresentatives = (
  graph: OrganizationGraph,
  team: GraphTeam,
  seen: readonly string[] = []
): string[] => {
  // The graph walk already refuses cycles; this guard keeps the function total on its own.
  if (seen.includes(team.source)) return fail(`Cycle detected while resolving representatives for ${team.manifest.name}`);
  const { external, lead, mode } = team.manifest;
  const selected = external ?? (mode === "hierarchical" && lead ? [lead] : team.members.map((member) => member.id));
  const representatives: string[] = [];
  for (const slot of selected) {
    const member = team.members.find((entry) => entry.id === slot) as GraphTeamMember;
    if (member.kind === "agent") {
      representatives.push(member.id);
      continue;
    }
    const child = graph.teams.get(member.source) as GraphTeam;
    representatives.push(...resolveRepresentatives(graph, child, [...seen, team.source]));
  }
  return [...new Set(representatives)];
};
