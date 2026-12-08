import type { ResolvedAuthProfile } from "../auth/types.js";
import type { CompileProjectResult } from "../compiler/compileProjectTypes.js";
import type { DockerDeploymentTarget } from "../target/dockerTargetTypes.js";

import type { RuntimeAvailability as Availability, RuntimeDrainTarget as RuntimeControlTarget } from "../runtime/operations.js";
import type { NotifierConfig, NotifyResult, ReleaseNotification } from "./notify.js";
import type { PostDeployContext, PostDeployHook, PostDeployResult } from "./postDeploy.js";
import type { PruneResult, RunningUnit, SettleOptions } from "./releaseDocker.js";

export * from "../runtime/legacyReleaseTypes.generated.js";

export interface ReleaseRequest {
  authProfile?: ResolvedAuthProfile | null;
  authProfileName?: string | null;
  /** `release` (default) builds workspace bundles only from clean committed inputs. */
  bundleIdentity: "dev" | "release";
  deployment: string;
  dockerCommand: string;
  dockerContext?: string;
  /** Set from the pinned target when it is a `DOCKER_HOST` daemon. */
  dockerHost?: string;
  /** False only when the operator explicitly accepts killing in-flight turns. */
  drain: boolean;
  drainPollMs: number;
  drainTimeoutMs: number;
  envFileEnv: Record<string, string>;
  envFilePath?: string;
  force: boolean;
  imageRepository?: string;
  inputPath: string;
  log: (line: string) => void;
  notifier: NotifierConfig;
  notifyDeferredAfterMs: number;
  now?: () => Date;
  outputDirectory?: string;
  /** Runs once the new container settled and admits; must exit 0 before the release is recorded. */
  postDeploy?: PostDeployHook | null;
  /** Overrides `<SPAWNFILE_HOME>/releases`. */
  releaseRoot?: string;
  settle: SettleOptions;
  signal?: AbortSignal;
  /** The Docker daemon every step of this release talks to, pinned once at the start. */
  target?: DockerDeploymentTarget;
}

export interface CompiledRelease {
  compileMs: number;
  compileResult: CompileProjectResult;
  identity: string;
  repository: string;
}

export interface BuiltRelease {
  buildMs: number | null;
  imageId: string;
  imageTag: string;
  skipped: boolean;
}

export interface DeployedRelease {
  containerName: string;
  deployMs: number;
}

export interface PreparedInputs {
  authProfile: ResolvedAuthProfile | null;
  envFileEnv: Record<string, string>;
}

/**
 * Every effect a release has, injectable so the ORDER (drain before deploy,
 * resume on abort, never deploy on a drain timeout) is asserted by tests
 * rather than by a comment.
 */
export interface ReleaseDependencies {
  build(request: ReleaseRequest, compiled: CompiledRelease, imageTag: string): Promise<BuiltRelease>;
  compile(request: ReleaseRequest): Promise<CompiledRelease>;
  /** Deploys while the caller holds the deployment lock (see `lockDeployment`). */
  deploy(request: ReleaseRequest, imageTag: string): Promise<DeployedRelease>;
  inspectUnit(request: ReleaseRequest, containerRef: string): Promise<RunningUnit | null>;
  /** The same home lock `up` takes, held from the drain through the swap. */
  lockDeployment(deployment: string): Promise<() => Promise<void>>;
  notify(config: NotifierConfig, notification: ReleaseNotification): Promise<NotifyResult>;
  /** Reads the env file and auth profile inside the release, so their failures are reported like any other. */
  prepare(request: ReleaseRequest): Promise<PreparedInputs>;
  prune(request: ReleaseRequest, repository: string, keep: readonly (string | null)[]): Promise<PruneResult>;
  /** Runtime kinds inside the running image, from its embedded distribution report. */
  runtimesOf(request: ReleaseRequest, imageId: string): Promise<string[]>;
  requestDrain(target: RuntimeControlTarget): Promise<Availability>;
  /**
   * The Docker daemon this release talks to, with its endpoint fingerprint:
   * an explicit `--context`, else what the Docker CLI would use
   * (`DOCKER_HOST`, `DOCKER_CONTEXT` or the selected context).
   */
  pinTarget(request: ReleaseRequest): Promise<DockerDeploymentTarget>;
  /** Throws when a recorded target's endpoint is no longer the one its name resolves to. */
  verifyTarget(request: ReleaseRequest, target: DockerDeploymentTarget): Promise<void>;
  requestResume(target: RuntimeControlTarget): Promise<Availability>;
  runPostDeploy(request: ReleaseRequest, hook: PostDeployHook, context: PostDeployContext): Promise<PostDeployResult>;
  settle(request: ReleaseRequest, containerRef: string): Promise<RunningUnit>;
  waitForDrained(target: RuntimeControlTarget, options: WaitForDrainedOptions): Promise<DrainWait>;
}

export interface WaitForDrainedOptions {
  now?: () => number;
  pollMs: number;
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs: number;
}

export type DrainWait = { drained: true; waitedMs: number } |
  { drained: false; reason: "interrupted" | "timeout"; waitedMs: number };
