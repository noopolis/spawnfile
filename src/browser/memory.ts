import type { MemoryBank } from "../manifest/memorySchemas.js";

import { compareText } from "./paths.js";
import {
  type GraphTeam,
  type GraphTeamMember,
  type OrganizationGraph,
  displaySource,
  resolveRepresentatives
} from "./resolveOrganization.js";
import type { BrowserMemoryBank } from "./types.js";

export interface ResolvedMemory {
  banks: BrowserMemoryBank[];
  /** Accessible bank refs per agent id. */
  access: ReadonlyMap<string, readonly string[]>;
}

type MemoryBankDraft = Omit<BrowserMemoryBank, "ref">;

const qualifiedRef = (bank: MemoryBankDraft): string => `${bank.ownerKind}:${bank.ownerId}/${bank.id}`;

/** Mirrors the compiler's store defaults: file stores are durable unless declared ephemeral. */
const persistenceModeOf = (store: MemoryBank["store"]): BrowserMemoryBank["persistenceMode"] => {
  if (store.kind === "memory") return "ephemeral";
  if (store.kind === "postgres") return "durable";
  return store.persistence?.mode ?? "durable";
};

/** A child-team slot reaches only that team's representatives, never its private members. */
const resolveTeamBankMembers = (graph: OrganizationGraph, team: GraphTeam, bank: MemoryBank): string[] => {
  const agentIds = new Set<string>();
  for (const slot of bank.access?.members ?? team.members.map((member) => member.id)) {
    // `parseManifest` already refuses an access list that names an unknown slot.
    const member = team.members.find((entry) => entry.id === slot) as GraphTeamMember;
    if (member.kind === "agent") {
      agentIds.add(member.id);
      continue;
    }
    for (const agentId of resolveRepresentatives(graph, graph.teams.get(member.source) as GraphTeam)) agentIds.add(agentId);
  }
  return [...agentIds].sort(compareText);
};

/**
 * Resolves declared agent and team memory banks into concrete agent access.
 * Only the access facts leave this module: store kinds, paths, volume names,
 * DSN secrets and index endpoints are never copied.
 */
export const resolveMemory = (graph: OrganizationGraph): ResolvedMemory => {
  const drafts: MemoryBankDraft[] = [];
  for (const agent of graph.agents.values()) {
    for (const bank of agent.manifest.memory ?? []) {
      drafts.push({
        id: bank.id, members: [agent.id], ownerId: agent.id, ownerKind: "agent",
        persistenceMode: persistenceModeOf(bank.store), scope: "agent"
      });
    }
  }
  for (const team of graph.teams.values()) {
    for (const bank of team.manifest.memory ?? []) {
      drafts.push({
        id: bank.id, members: resolveTeamBankMembers(graph, team, bank),
        ownerId: displaySource(team.source), ownerKind: "team",
        persistenceMode: persistenceModeOf(bank.store), scope: bank.access?.members ? "members" : "team"
      });
    }
  }

  const idCounts = new Map<string, number>();
  for (const { id } of drafts) idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
  const banks = drafts
    .map((draft): BrowserMemoryBank => ({
      ...draft,
      ref: idCounts.get(draft.id) === 1 ? draft.id : qualifiedRef(draft)
    }))
    .sort((left, right) => compareText(left.ref, right.ref));

  return {
    access: new Map([...graph.agents.keys()].map((agentId) => [
      agentId,
      banks.filter((bank) => bank.members.includes(agentId)).map((bank) => bank.ref)
    ])),
    banks
  };
};
