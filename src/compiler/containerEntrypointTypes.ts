import type { MoltnetArtifacts } from "./moltnetArtifactTypes.js";
import type { BackedMountRequirement } from "./containerBackedMountRender.js";

export interface EntrypointOptions {
  hasMoltnet?: boolean;
  hasStagedMoltnetBinaries?: boolean;
  hasWorkspaceBundles?: boolean;
  moltnet?: {
    externalParticipantArtifacts?: NonNullable<MoltnetArtifacts["externalParticipantArtifacts"]>;
    nodePlans: MoltnetArtifacts["nodePlans"];
    serverPlans: MoltnetArtifacts["serverPlans"];
  };
  moltnetPublishedPorts?: number[];
  /**
   * Durable mounts this image requires a launcher to attach. Drives the
   * fail-closed `require_backed_mount` guard; see containerBackedMountRender.ts.
   */
  persistentMounts?: readonly BackedMountRequirement[];
  persistentMountPaths?: string[];
}
