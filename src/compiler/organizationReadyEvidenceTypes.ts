import type { WORLD_BINDINGS_IMAGE_PATH } from "../distribution/types.js";
import type { RuntimeReadinessEvidence } from "../runtime/operations.js";

export const ORGANIZATION_READINESS_EVIDENCE_VERSION =
  "spawnfile.organization-ready-evidence.v1" as const;

export interface OrganizationReadinessEvidence {
  readonly version: typeof ORGANIZATION_READINESS_EVIDENCE_VERSION;
  readonly compileFingerprint: string;
  readonly compileVersion: string;
  readonly projectLabel: string;
  readonly organizationMembers: readonly { readonly memberId: string; readonly nodeId: string }[];
  readonly worldBindings: {
    readonly schema: "simfile.world-bindings.v1";
    readonly artifactPath: typeof WORLD_BINDINGS_IMAGE_PATH;
    readonly digest: string;
    readonly assignments: readonly { readonly memberId: string; readonly nodeId: string }[];
  } | null;
  readonly runtimeReceipts?: readonly (RuntimeReadinessEvidence & { readonly runtime: string })[];
  readonly networks: readonly {
    readonly id: string;
    readonly mode: "external" | "managed";
    readonly internalPort: number | null;
    readonly rooms: readonly { readonly id: string; readonly members: readonly string[] }[];
    readonly nodes: readonly {
      readonly nodeId: string;
      readonly memberId: string;
      readonly configPath: string;
      readonly receiptPath: string;
      readonly sha256: string;
    }[];
  }[];
  readonly hasExternalMoltnet: boolean;
}
