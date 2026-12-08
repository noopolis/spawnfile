import type { ModelAuthMethod } from "../shared/index.js";

export interface EmittedFile {
  content: string;
  mode?: number;
  /** Canonical slash-separated file path relative to this output scope. */
  path: string;
}

export interface RuntimeContainerInstancePaths {
  configPathTemplate: string;
  homePathTemplate?: string;
  sourceWorkspacePathTemplate?: string;
  workspacePathTemplate: string;
}

export interface RuntimeContainerConfigEnvBinding {
  envName: string;
  generated?: boolean;
  /** Legacy dot paths remain supported; structured paths address arbitrary JSON keys exactly. */
  jsonPath: string | readonly string[];
  transform?: RuntimeContainerConfigValueTransform;
}

export type RuntimeHomeAuthMethod = "claude-code" | "codex";

export interface RuntimeContainerMeta {
  /** These model logins are prepared per instance by the adapter for project and image launches. */
  adapterManagedAuthMethods?: readonly ModelAuthMethod[];
  /** Supported profile imports mounted into a home only for an explicit matching method. */
  rawHomeAuthImports?: readonly RuntimeHomeAuthMethod[];
  configFileName: string;
  configEnvBindings?: RuntimeContainerConfigEnvBinding[];
  configPathEnv?: string;
  env?: Array<{
    description: string;
    generated?: boolean;
    name: string;
    required: boolean;
  }>;
  homeEnv?: string;
  instancePaths: RuntimeContainerInstancePaths;
  globalNpmPackages?: string[];
  port?: number;
  portStride?: number;
  portEnv?: string;
  postRootfsCommands?: string[];
  standaloneBaseImage: string;
  startCommand: string[];
  staticEnv?: Record<string, string>;
  systemDeps: string[];
}

export type RuntimeContainerConfigValueTransform = "bearer";

export interface ContainerTargetAgentPaths {
  workspacePath: string;
  homePath: string | null;
  skillRoots: string[];
}
