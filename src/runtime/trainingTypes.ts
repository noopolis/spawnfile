import type { ResolvedAuthProfile, SubscriptionRealmBinding } from "../auth/types.js";
import type { TrainingContext } from "../compiler/training/contract.js";
import type { TrialCacheMode } from "../compiler/training/trial/cache/mode.js";
import type { CompileProjectResult } from "../compiler/compileProjectTypes.js";
import type { DockerRunInvocation, DockerRunInvocationOptions } from "../compiler/runProjectDockerTypes.js";
import type { Manifest } from "../manifest/index.js";
import type { CliDependencies, CliIO } from "../training/cli/index.js";
import type {
  InferenceProviderDescriptor, Observation, ObservationCoverage, SceneAgentPort, StopReceipt, SubjectAdapter, SubjectAdapterRegistration,
  SubjectOutput, SubjectStart, Usage
} from "../training/index.js";

export type { InferenceProviderDescriptor, Observation, ObservationCoverage, StopReceipt, SubjectAdapter, SubjectOutput, SubjectStart, Usage };
import type {
  RuntimeTrainingGraderContribution,
  RuntimeTrainingInferenceContribution
} from "./trainingProviderTypes.js";

export type {
  RuntimeTrainingGraderContribution,
  RuntimeTrainingInferenceContribution
} from "./trainingProviderTypes.js";

/** One compiled agent, running as its normal container user. All paths are inside that trial. */
export interface NativeTrainingInstance {
  configPath: string;
  homePath: string;
  workspacePath: string;
  /** Loopback port assigned to the native service in this trial container. */
  port?: number;
  exec(argv: readonly string[], options?: {
    env?: Readonly<Record<string, string>>;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<string>;
  readFile(absolutePath: string): Promise<string | null>;
}

export interface NativeTrainingTurn {
  trialId: string;
  wakeId: string;
  /** The harness session stays the same for all turns of this isolated trial. */
  sessionId: string;
  text: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface NativeTrainingReply {
  text: string;
  observations?: readonly Observation[];
  toolCoverage: ObservationCoverage;
  usage?: Usage | null;
}

/** Adapters implement their native delivery and decode only evidence belonging to this turn. */
export interface NativeTrainingDriver {
  /** Settings needed by the native service before the first training turn. */
  serviceEnvironment?: Record<string, string>;
  run(instance: NativeTrainingInstance, turn: NativeTrainingTurn): Promise<NativeTrainingReply>;
}

/** How a training hook compiles a trial project; Spawnfile's own compile options narrowed to what trials set. */
export interface RuntimeTrainingCompileOptions {
  deploymentLineage: string;
  manifestOverrides?: ReadonlyMap<string, Manifest>;
  outputDirectory: string;
}

/**
 * Spawnfile services a training hook calls instead of importing the compiler.
 * The compiler loads every runtime adapter, so an adapter that imported it
 * would depend on itself; Spawnfile passes these in with every hook call.
 */
export interface RuntimeTrainingHost {
  compileProject(manifestPath: string, options: RuntimeTrainingCompileOptions): Promise<CompileProjectResult>;
  buildCompiledProject(manifestPath: string, compiled: CompileProjectResult, options: { imageTag: string }): Promise<unknown>;
  createDockerRunInvocation(compiled: CompileProjectResult, image: string, options: DockerRunInvocationOptions): Promise<DockerRunInvocation>;
  /** Runs the invocation and removes its support files. */
  runDockerInvocation(invocation: DockerRunInvocation): Promise<void>;
  /** Builds the image of a fresh one-runtime project and returns its tag. */
  buildRuntimeImage(runtime: string): Promise<string>;
  /** Runs Spawnfile's training CLI in process. */
  invokeTrainingCore(argv: readonly string[], io: CliIO, dependencies?: CliDependencies): Promise<number>;
  /** Spawnfile's native trial runner behind `nativeTrainingCapability`. */
  runNativeTraining(runtime: string, driver: NativeTrainingDriver, options: RuntimeTrainingRunOptions): Promise<number>;
}

export interface RuntimeTrainingStreams {
  stdout(line: string): void;
  stderr(line: string): void;
}

export interface TrainingRunControls {
  trialCache?: TrialCacheMode;
  cacheDir?: string;
  judgeConcurrency?: number;
  realmLock?: "wait" | "fail";
}

export interface RuntimeTrainingRunOptions {
  context: TrainingContext;
  args: readonly string[];
  dryRun: boolean;
  authProfile?: string;
  controls?: TrainingRunControls;
  timeoutMs: number;
  streams: RuntimeTrainingStreams;
  signal?: AbortSignal;
  host: RuntimeTrainingHost;
}

export interface RuntimeTrainingJudgeOptions extends TrainingRunControls {
  authProfile: string;
  out: string;
  streams: RuntimeTrainingStreams;
  signal?: AbortSignal;
  host: RuntimeTrainingHost;
}

export interface RuntimeTrainingLoginOptions {
  image?: string;
  instance?: string;
  engine: string;
  profileName: string;
  dryRun?: boolean;
  host: RuntimeTrainingHost;
}

export type RuntimeTrainingLoginResult = ({ binding: SubscriptionRealmBinding } | { nativeVolume: string }) & {
  command: readonly string[];
  profile: ResolvedAuthProfile;
}

export interface TrainingCredentialOperations {
  stage?(source: string): Promise<string>;
  prepareAuthority?(source: string, dockerContext: string): Promise<string>;
  writeBack?(profile: string, candidate: string, journalFile: string): Promise<boolean>;
}

/** What a runtime needs to start one native agent per scene member. */
export interface RuntimeTrainingSceneAgentsOptions {
  /** Command and leading arguments that start the runtime's one-agent host. */
  readonly command: readonly string[];
  readonly root: string;
  readonly runId: string;
  readonly endpoint: { readonly baseUrl: string; readonly compatibility: "openai" | "anthropic" };
  /** Environment variable holding the endpoint key; the value never reaches disk. */
  readonly keyEnv: string;
}

/** Admission is synchronous metadata, while native execution is loaded only when requested. */
export interface RuntimeTrainingCapability {
  adapterId?: string;
  engines?: readonly string[];
  subject?(): Promise<SubjectAdapterRegistration>;
  run?(options: RuntimeTrainingRunOptions): Promise<number>;
  openJudges?(options: RuntimeTrainingJudgeOptions): Promise<{ close(): Promise<void> }>;
  /** Social training scenes: one native agent per scene member, recorded in the runtime's own trace formats. */
  sceneAgents?(options: RuntimeTrainingSceneAgentsOptions): Promise<SceneAgentPort>;
  login?: {
    supportsEngine(engine: string): boolean;
    run(options: RuntimeTrainingLoginOptions): Promise<RuntimeTrainingLoginResult>;
  };
  loadInferenceProviders?(): Promise<RuntimeTrainingInferenceContribution>;
  loadGraderProviders?(): Promise<RuntimeTrainingGraderContribution>;
  credentials?: Readonly<Record<string, () => Promise<TrainingCredentialOperations>>>;
}
