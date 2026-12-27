import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { getManifestPath, resolveProjectPath } from "../../../filesystem/index.js";
import { isAgentManifest, isReferencedMember, loadManifest, type Manifest, type TeamManifest } from "../../../manifest/index.js";
import { SpawnfileError } from "../../../shared/index.js";

/** The candidate's instructions become this agent's system document. */
export const TRIAL_INSTRUCTIONS_FILE = "TRAINING_INSTRUCTIONS.md";

/** What a trial compiles: the project's own root manifest, with these manifests replaced in memory. */
export interface TrialProject {
  manifestPath: string;
  manifestOverrides: ReadonlyMap<string, Manifest>;
}

const fail = (message: string): never => { throw new SpawnfileError("validation_error", message); };

const withoutScheduledConsolidation = (memory: NonNullable<Manifest["memory"]>): NonNullable<Manifest["memory"]> =>
  memory.map((bank) => {
    if (bank.consolidation?.mode !== "scheduled") return bank;
    const { schedule: _schedule, ...consolidation } = bank.consolidation;
    return { ...bank, consolidation: { ...consolidation, mode: "disabled" } };
  });

/** Whether a member speaks for its team in a parent context, before the trial trims the team around it. */
const isRepresentative = (team: TeamManifest, memberId: string | undefined): boolean => {
  const selected = team.external ?? (team.mode === "hierarchical" && team.lead ? [team.lead] : undefined);
  return selected === undefined || selected.includes(memberId!);
};

/** The member chain from a team down to the subject's manifest, by referenced members. */
const chainTo = async (teamPath: string, subjectPath: string, seen = new Set<string>()): Promise<{ manifestPath: string; manifest: Manifest; memberId?: string }[] | null> => {
  if (seen.has(teamPath)) return null;
  seen.add(teamPath);
  const { manifest } = await loadManifest(teamPath);
  if (teamPath === subjectPath) return [{ manifestPath: teamPath, manifest }];
  if (isAgentManifest(manifest)) return null;
  for (const member of manifest.members ?? []) {
    if (!isReferencedMember(member)) continue;
    const childPath = getManifestPath(resolveProjectPath(teamPath, member.ref));
    const below = await chainTo(childPath, subjectPath, seen);
    if (below) return [{ manifestPath: teamPath, manifest, memberId: member.id }, ...below];
  }
  return null;
};

/**
 * The trial's organization is the subject's own project, compiled from its own files so every team
 * inheritance (shared environment, MCP servers, workspace resources, docs) and every relative path holds,
 * with manifests replaced in memory: each team on the way down keeps only the member leading to the
 * subject and no networks or external participants; the subject loses its surfaces (federation), schedule
 * and training block and takes the candidate prompt as its system document. Memory banks remain available
 * with scheduled consolidation disabled so trial wakes come only from the training caller. Trimming makes
 * the kept member its team's lead, so a team above a private member grants its banks to no one: that member
 * never had them.
 */
export const writeTrialProject = async (
  projectManifestPath: string, agentManifestPath: string, instructions: string, directory: string
): Promise<TrialProject> => {
  const root = path.resolve(projectManifestPath), subject = path.resolve(agentManifestPath);
  const chain = await chainTo(root, subject)
    ?? fail(`Training subject ${subject} is not a referenced member of ${root}`);
  const agent = chain.at(-1)!.manifest;
  if (!isAgentManifest(agent)) return fail("A production-booted training subject must be declared in its own agent Spawnfile");
  await mkdir(directory, { recursive: true });
  const instructionsPath = path.join(directory, TRIAL_INSTRUCTIONS_FILE);
  await writeFile(instructionsPath, instructions);
  const overrides = new Map<string, Manifest>();
  const lastPrivate = chain.findLastIndex(({ manifest, memberId }) => !isAgentManifest(manifest) && !isRepresentative(manifest, memberId));
  for (const [index, link] of chain.slice(0, -1).entries()) {
    if (isAgentManifest(link.manifest)) continue;
    const { networks: _networks, external_participants: _participants, external, ...team } = link.manifest;
    const memory = team.memory && withoutScheduledConsolidation(team.memory);
    const keptExternal = external?.filter((id) => id === link.memberId);
    overrides.set(link.manifestPath, {
      ...team, members: (team.members ?? []).filter((member) => member.id === link.memberId),
      ...(keptExternal?.length ? { external: keptExternal } : {}),
      ...(memory === undefined ? {} : { memory: index < lastPrivate ? memory.map((bank) => ({ ...bank, access: { members: [] } })) : memory }),
      ...(team.lead === undefined ? {} : { lead: link.memberId! })
    } as Manifest);
  }
  const { schedule: _schedule, surfaces: _surfaces, training: _training, ...kept } = agent;
  const system = path.relative(path.dirname(subject), instructionsPath).split(path.sep).join("/");
  overrides.set(subject, {
    ...kept,
    ...(kept.memory === undefined ? {} : { memory: withoutScheduledConsolidation(kept.memory) }),
    workspace: { ...kept.workspace, docs: { ...kept.workspace?.docs, system } }
  } as Manifest);
  return { manifestPath: root, manifestOverrides: overrides };
};
