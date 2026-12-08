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
