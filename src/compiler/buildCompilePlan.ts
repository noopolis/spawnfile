import {
  getCanonicalManifestPath,
  getManifestPath
} from "../filesystem/index.js";
import {
  loadManifest,
  isAgentManifest,
  type LoadedManifest
} from "../manifest/index.js";
import { assertRootOnlyAdapters } from "./projectManifestGraph.js";
import { assertRuntimeSupportsAgentWiring } from "../runtime/wiringSelection.js";
import { assignStableNodeIds } from "./helpers.js";
import { resolvePlanMcpPlaceholders } from "./mcpPlaceholders.js";
import { CompilePlan, CompilePlanEdge, CompilePlanNode, ResolvedTeamMembershipContext } from "./types.js";
import { resolvePlanMoltnetAttachments } from "./moltnetResolution.js";
import { resolvePlanMemoryAccess } from "./memoryResolution.js";
import { resolveMoltnetRoomMemberships } from "./moltnetRoomMemberships.js";
import { createRuntimeGroups } from "./buildCompilePlanRuntime.js";
import { validateAllowedWakeSenders } from "./moltnetAllowedWakeSendersValidation.js";
import { resolvePlanTrainingSources } from "./training/resolution.js";
import {
  createCompilePlanTraversal,
  type InternalNode
} from "./buildCompilePlanTraversal.js";
import { resolveOrganizationIdentity } from "./organizationIdentity.js";
import {
  resolveMoltnetExternalParticipantIntents,
  validateB31MoltnetAuth
} from "./organizationExternalParticipants.js";

export interface BuildCompilePlanOptions {
  /**
   * Manifests to use in place of the files at these canonical paths, already validated. Relative paths in an
   * override still resolve from its file's directory. Training trials compile one member of an organization this way.
   */
  manifestOverrides?: ReadonlyMap<string, LoadedManifest["manifest"]>;
}

export const buildCompilePlan = async (inputPath: string, options: BuildCompilePlanOptions = {}): Promise<CompilePlan> => {
  const rootManifestPath = getCanonicalManifestPath(getManifestPath(inputPath));
  const loadCache = new Map<string, Promise<LoadedManifest>>();
  const nodeCache = new Map<string, InternalNode>();
  const fingerprintCache = new Map<string, string>();
  const edges: CompilePlanEdge[] = [];
  const memberships = new Map<string, ResolvedTeamMembershipContext>();

  const getLoadedManifest = (manifestPath: string): Promise<LoadedManifest> => {
    const canonicalPath = getCanonicalManifestPath(manifestPath);
    const cached = loadCache.get(canonicalPath);
    if (cached) {
      return cached;
    }

    const override = options.manifestOverrides?.get(canonicalPath);
    const promise = (override ? Promise.resolve({ manifest: override, manifestPath: canonicalPath }) : loadManifest(canonicalPath))
      .then((loaded) => assertRootOnlyAdapters(loaded, rootManifestPath));
    loadCache.set(canonicalPath, promise);
    return promise;
  };

  const { visitAgent, visitTeam } = createCompilePlanTraversal({
    getLoadedManifest,
    nodeCache,
    edges,
    fingerprintCache,
    memberships
  });

  const rootLoadedManifest = await getLoadedManifest(rootManifestPath);
  if (isAgentManifest(rootLoadedManifest.manifest)) {
    await visitAgent(rootManifestPath, { isSubagent: false });
  } else {
    await visitTeam(rootManifestPath);
  }

  const nodes = assignStableNodeIds(
    [...nodeCache.values()]
      .sort((left, right) => left.source.localeCompare(right.source))
      .map((node) => ({
        id: "",
        kind: node.value.kind,
        runtimeName: node.runtimeName,
        slug: "",
        source: node.source,
        value: node.value
      }))
  );

  resolvePlanMcpPlaceholders(nodes);
  resolvePlanTrainingSources(nodes);

  const idBySource = new Map(nodes.map((node) => [node.value.source, node.id]));

  const compilePlanNodes: CompilePlanNode[] = nodes;
  const compilePlanEdges = edges.map((edge) => ({
    ...edge,
    from: idBySource.get(edge.from) ?? edge.from,
    to: idBySource.get(edge.to) ?? edge.to
  }));

  const compilePlan: CompilePlan = {
    edges: compilePlanEdges,
    memberships: [...memberships.values()].sort((left, right) =>
      `${left.agentSource}:${left.teamSource}:${left.memberId}`.localeCompare(
        `${right.agentSource}:${right.teamSource}:${right.memberId}`
      )
    ),
    nodes: compilePlanNodes,
    root: rootManifestPath,
    runtimes: createRuntimeGroups(compilePlanNodes)
  };

  const organizationIdentity = resolveOrganizationIdentity(compilePlan);
  if (organizationIdentity) compilePlan.organizationIdentity = organizationIdentity;
  // Reject duplicate or invalid authored actor selections before attachment
  // synthesis can merge them into a single canonical attachment.
  validateB31MoltnetAuth(compilePlan);
  const externalParticipantIntents = resolveMoltnetExternalParticipantIntents(compilePlan);
  if (organizationIdentity) compilePlan.moltnetExternalParticipantIntents = externalParticipantIntents;
  compilePlan.moltnetRoomMemberships = resolveMoltnetRoomMemberships(compilePlan);
  resolvePlanMemoryAccess(compilePlan);
  resolvePlanMoltnetAttachments(compilePlan);
  // Recheck the actual canonical attachments emitted after representative
  // synthesis and duplicate merging.
  validateB31MoltnetAuth(compilePlan);
  validateAllowedWakeSenders(compilePlan);
  for (const node of compilePlanNodes) {
    if (node.value.kind === "agent") assertRuntimeSupportsAgentWiring(node.value);
  }

  return compilePlan;
};
