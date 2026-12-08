export type DockerDeploymentTarget =
  | { endpoint_fingerprint: string; kind: "context"; name: string }
  | { endpoint_fingerprint: string; kind: "docker-context"; context: string }
  | { kind: "host"; value: string };

export type DockerTargetExecFile = (
  file: string,
  args: string[],
  options: { signal?: AbortSignal; stdin?: Uint8Array; timeout: number }
) => Promise<{ stderr: string; stdout: string }>;

export interface ResolveDockerDeploymentTargetOptions {
  context?: string | null;
  dockerCommand?: string;
  dockerHost?: string | null;
  execFile?: DockerTargetExecFile;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** Inputs for the named-context-only target-resource selection operation. */
export interface SelectTargetOptions {
  DOCKER_HOST?: unknown;
  context?: unknown;
  dockerCommand?: unknown;
  dockerHost?: unknown;
  endpoint?: unknown;
  execFile?: DockerTargetExecFile;
  host?: unknown;
  signal?: AbortSignal;
  timeoutMs?: unknown;
}
