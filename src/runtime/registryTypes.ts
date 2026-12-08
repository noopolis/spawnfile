import type { RuntimeLifecycleStatus } from "../shared/index.js";
import type { RuntimeTrainingCapability } from "./trainingTypes.js";

export type RuntimeRegistryInstall =
  | {
      capabilityReceipt?: string;
      /** Per-architecture receipts embedded in a multi-architecture image index. */
      capabilityReceipts?: RuntimeCapabilityReceipts;
      contractManifestSha256?: string;
      digest?: string;
      image: string;
      kind: "container_image";
      tag: string;
    }
  | {
      kind: "github_release_archive";
      assets: Record<string, string>;
      binary: string;
      repository: string;
      tag: string;
    }
  | {
      kind: "npm";
      package: string;
      version: string;
    }
  | {
      kind: "source_repo";
    };

export type RuntimeCapabilityReceipts = Partial<Record<"amd64" | "arm64", string>>;

export interface RuntimeRegistryEntry {
  training?: RuntimeTrainingCapability;
  defaultBranch: string;
  install?: RuntimeRegistryInstall;
  name: string;
  ref: string;
  remote: string;
  status: RuntimeLifecycleStatus;
}
