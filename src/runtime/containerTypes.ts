import type { RuntimeCapabilityReceipts } from "./registryTypes.js";

export const RUNTIME_INSTALL_ROOT = "/opt/spawnfile/runtime-installs";

export interface RuntimeInstallRecipe {
  /** Preferred image when composing a compatible container. */
  baseImage?: string;
  /** An installation that depends on the image's system libraries must use this base. */
  requiredBaseImage?: string;
  commands: string[];
  copyCommands: string[];
  /**
   * Container environment variables this recipe's container must be
   * started with. Always includes NOOPOLIS_RUN_ID (see
   * src/runtime/common.ts) when a run id is available, so every authority
   * container stamps causal events with the same run_id — never a value
   * read from model output.
   */
  env: Record<string, string>;
  runtimeName: string;
  runtimeRoot: string;
}

export type RuntimeInstallSelection =
  | {
      ecosystem: "go" | "node";
      capabilityReceipt?: string;
      capabilityReceipts?: RuntimeCapabilityReceipts;
      contractManifestSha256?: string;
      digest?: string;
      image: string;
      installHint: string;
      kind: "container_image";
      runtimeName: string;
      runtimeRef: string;
      selectionSource: "runtime_registry_install";
      tag: string;
    }
  | {
      binaryName: string;
      ecosystem: "go";
      installHint: string;
      kind: "github_release_archive";
      repository: string;
      runtimeName: string;
      runtimeRef: string;
      selectionSource: "runtime_registry_install";
      tag: string;
      versionedAssets: Record<string, string>;
    }
  | {
      ecosystem: "node";
      installHint: string;
      kind: "npm";
      packageName: string;
      runtimeName: string;
      runtimeRef: string;
      selectionSource: "runtime_registry_install";
      version: string;
    }
  | {
      ecosystem: "go" | "node";
      installHint: string;
      kind: "source_repo";
      remote: string;
      runtimeName: string;
      runtimeRef: string;
      selectionSource: "runtime_registry_ref";
    };
