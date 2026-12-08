import type { ResolvedAuthProfile } from "../auth/types.js";

export interface DockerRunInvocation {
  args: string[];
  command: string;
  containerName: string | null;
  cwd: string;
  detach: boolean;
  deploymentName?: string | null;
  deploymentLabels?: Readonly<Record<string, string>>;
  dockerContext?: string | null;
  dockerHost?: string | null;
  envFilePath: string;
  /** Host-stable credential realms that must have at most one live deployment. */
  exclusiveReattachVolumes?: readonly string[];
  imageTag: string;
  onDetachedStarted?: (result: DockerRunResult) => Promise<void>;
  /** Ephemeral guard; never serialized into reports, records, or labels. */
  prepareCredentialDocker?(invocation: DockerRunInvocation): Promise<DockerRunInvocation>;
  supportDirectory: string;
}

export interface DockerRunResult {
  containerId?: string;
  containerName?: string;
  deploymentLabels?: Readonly<Record<string, string>>;
  imageId?: string;
}

export type DockerRunRunner = (invocation: DockerRunInvocation) => Promise<DockerRunResult | void>;

/** How `createDockerRunInvocation` runs a compiled image. */
export interface DockerRunInvocationOptions {
  authProfile?: ResolvedAuthProfile | null;
  cliCredential?: { name: string; value: string };
  command?: readonly string[]; // after the image: its own one-shot command (`auth agy login --config <path>`)
  /** See `RuntimeAuthPreparationInput.containerCredentialUid`. */
  containerCredentialUid?: number;
  containerName?: string;
  detach?: boolean;
  deploymentName?: string;
  dockerCommand?: string;
  dockerContext?: string;
  dockerHost?: string;
  envFilePath?: string;
  interactive?: boolean; // attach the operator's terminal (`-it`) to a foreground run
  network?: string; // a user-defined network to join (a training run's private gateway network)
}
