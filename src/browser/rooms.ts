import { SpawnfileError } from "../shared/errors.js";

import { compareText } from "./paths.js";
import {
  type GraphAgent,
  type GraphTeam,
  type OrganizationGraph,
  displaySource,
  resolveRepresentatives
} from "./resolveOrganization.js";
import type { BrowserRoom, BrowserRoomBinding, BrowserRoomWritePolicy } from "./types.js";

export interface ResolvedRooms {
  rooms: BrowserRoom[];
  /** Room bindings per agent id. */
  bindings: ReadonlyMap<string, BrowserRoomBinding[]>;
}

interface RoomDraft {
  network: string;
  room: string;
  name?: string;
  visibility?: "private" | "public";
  writePolicy?: BrowserRoomWritePolicy;
  declaredBy: Set<string>;
  members: Set<string>;
  externalMembers: Set<string>;
}

const fail = (message: string): never => {
  throw new SpawnfileError("validation_error", message);
};

export const roomKey = (network: string, room: string): string => `${network}\u0000${room}`;

const sorted = (values: Iterable<string>): string[] => [...new Set(values)].sort(compareText);

/** Mirrors native attachment validation: every declared attachment must fit each team the agent directly joins. */
const validateDeclaredAttachments = (graph: OrganizationGraph, agent: GraphAgent): void => {
  for (const attachment of agent.manifest.surfaces?.moltnet ?? []) {
    for (const membership of agent.memberships) {
      const team = graph.teams.get(membership.teamSource) as GraphTeam;
      const network = team.manifest.networks?.find((entry) => entry.id === attachment.network);
      if (!network) {
        return fail(`Agent ${agent.id} references unknown Moltnet network ${attachment.network} on team ${membership.teamName}`);
      }
      for (const roomId of Object.keys(attachment.rooms ?? {})) {
        const room = network.rooms.find((entry) => entry.id === roomId);
        if (!room) fail(`Agent ${agent.id} references unknown Moltnet room ${roomId} on network ${network.id}`);
        if (!room?.members.includes(membership.slot)) {
          fail(`Agent ${agent.id} cannot attach to Moltnet room ${roomId} because member ${membership.slot} is not in that room`);
        }
      }
    }
  }
};

const mergeRoomField = <T>(current: T | undefined, next: T | undefined, field: string, draft: RoomDraft): T | undefined => {
  if (current !== undefined && next !== undefined && current !== next) {
    fail(`Moltnet room ${draft.network}/${draft.room} is declared with conflicting ${field}: ${String(current)}; ${String(next)}`);
  }
  return current ?? next;
};

/**
 * Resolves declared Moltnet rooms into concrete members, bindings and writers.
 * A direct agent member is bound only when its own `surfaces.moltnet` names the
 * room. A child team in a parent room binds its representatives.
 */
export const resolveRooms = (graph: OrganizationGraph): ResolvedRooms => {
  for (const agent of graph.agents.values()) validateDeclaredAttachments(graph, agent);

  const drafts = new Map<string, RoomDraft>();
  const bindings = new Map<string, Map<string, BrowserRoomBinding>>();
  const serverOwners = new Map<string, boolean>();
  const bind = (agentId: string, binding: BrowserRoomBinding): void => {
    const perAgent = bindings.get(agentId) ?? new Map<string, BrowserRoomBinding>();
    const key = roomKey(binding.network, binding.room);
    const existing = perAgent.get(key);
    // A declared binding wins over a synthesized representative one.
    if (!existing || (existing.via === "representative" && binding.via === "declared")) perAgent.set(key, binding);
    bindings.set(agentId, perAgent);
  };
  const declaredWake = (agentId: string, network: string, room: string): BrowserRoomBinding | undefined => {
    const agent = graph.agents.get(agentId) as GraphAgent;
    const attachment = agent.manifest.surfaces?.moltnet?.find((entry) =>
      entry.network === network && entry.rooms !== undefined && Object.hasOwn(entry.rooms, room));
    if (!attachment) return undefined;
    const wake = attachment.rooms?.[room]?.wake;
    return { network, room, via: "declared", ...(wake ? { wake } : {}) };
  };

  for (const team of [...graph.teams.values()].sort((left, right) => compareText(left.source, right.source))) {
    for (const network of team.manifest.networks ?? []) {
      serverOwners.set(network.id, (serverOwners.get(network.id) ?? false) || network.server !== undefined);
      for (const room of network.rooms) {
        const key = roomKey(network.id, room.id);
        const draft = drafts.get(key) ?? {
          declaredBy: new Set<string>(), externalMembers: new Set<string>(), members: new Set<string>(),
          network: network.id, room: room.id
        };
        drafts.set(key, draft);
        draft.declaredBy.add(displaySource(team.source));
        draft.name = mergeRoomField(draft.name, room.name, "name", draft);
        draft.visibility = mergeRoomField(draft.visibility, room.visibility, "visibility", draft);
        draft.writePolicy = mergeRoomField(draft.writePolicy, room.write_policy, "write_policy", draft);
        for (const slot of room.members) {
          const member = team.members.find((entry) => entry.id === slot);
          if (!member) {
            draft.externalMembers.add(slot);
            continue;
          }
          if (member.kind === "agent") {
            draft.members.add(member.id);
            const binding = declaredWake(member.id, network.id, room.id);
            if (binding) bind(member.id, binding);
            continue;
          }
          const child = graph.teams.get(member.source) as GraphTeam;
          const representatives = resolveRepresentatives(graph, child);
          if (representatives.length === 0) {
            fail(`Team ${child.manifest.name} has no concrete representative for Moltnet room ${room.id} on ${team.manifest.name}`);
          }
          for (const agentId of representatives) {
            draft.members.add(agentId);
            bind(agentId, declaredWake(agentId, network.id, room.id)
              ?? { network: network.id, room: room.id, via: "representative", wake: "mentions" });
          }
        }
      }
    }
  }
  for (const [networkId, owned] of serverOwners) {
    if (!owned) fail(`Moltnet network ${networkId} has no server-bearing declaration`);
  }

  const attachedToNetwork = (network: string): string[] => sorted([...graph.agents.values()]
    .filter((agent) => agent.manifest.surfaces?.moltnet?.some((entry) => entry.network === network)
      || [...(bindings.get(agent.id)?.values() ?? [])].some((binding) => binding.network === network))
    .map((agent) => agent.id));

  const rooms = [...drafts.values()].map((draft): BrowserRoom => {
    const key = roomKey(draft.network, draft.room);
    const readers = sorted([...draft.members].filter((agentId) => bindings.get(agentId)?.has(key)));
    const writePolicy = draft.writePolicy ?? "members";
    const writers = writePolicy === "members" ? readers
      : writePolicy === "registered_agents" ? attachedToNetwork(draft.network) : [];
    return {
      declared_by: sorted(draft.declaredBy),
      external_members: sorted(draft.externalMembers),
      members: sorted(draft.members),
      ...(draft.name ? { name: draft.name } : {}),
      network: draft.network,
      readers,
      room: draft.room,
      ...(draft.visibility ? { visibility: draft.visibility } : {}),
      write_policy: writePolicy,
      writers
    };
  }).sort((left, right) => compareText(roomKey(left.network, left.room), roomKey(right.network, right.room)));

  return {
    bindings: new Map([...bindings].map(([agentId, perAgent]) => [
      agentId,
      [...perAgent.values()].sort((left, right) =>
        compareText(roomKey(left.network, left.room), roomKey(right.network, right.room)))
    ])),
    rooms
  };
};
