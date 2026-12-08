import { z } from 'zod';
import type { InferenceProviderRegistry } from '../contracts/inference-registry.js';
import type { GraderDependencies } from './grader/backend.js';
import type { TrainingModel } from '../contracts/training-config.js';
import type { InferenceGrantAuthority, InferenceProvider, SubjectAdapter } from '../contracts/index.js';
import type { BlobReference } from '../storage/index.js';
import type { DatasetRegistry } from '../contracts/dataset.js';
import type { EditPolicy } from '../candidates/index.js';
import type { NativePreparationContext, StoredTrialOptions } from '../experiments/index.js';
import type { SubjectAdapterRegistry } from '../subjects/index.js';

/** Adapter-owned durable experiment services, passed unchanged to integration hooks. */
export type NativeTrialServices = Readonly<Record<string, unknown>>;

export interface CliIO {
  cwd: string;
  stdout(text: string): void;
  stderr(text: string): void;
  signal?: AbortSignal;
}

/** Tests inject only the native/inference boundaries; experiment/storage code stays real. */
export interface CliDependencies {
  inferenceProviders?: InferenceProviderRegistry;
  subjects?: SubjectAdapterRegistry;
  /** Runtime composition supplies durable native services; the core treats their keys as opaque. */
  createTrialServices?: (stateRoot: string) => NativeTrialServices;
  /** Canonical host context, validated against pinned source bytes without a temporary receipt file. */
  spawnfileContext?: SpawnfileTrainingContext;
  grader?: GraderDependencies;
  /** Container integrations may bind internally; the launcher must publish only on host loopback. */
  viewerBindHost?: '127.0.0.1' | '0.0.0.0';
  adapter?: (runtime: string, options: { model: string; timeoutMs: number }) => SubjectAdapter;
  inference?: (timeoutMs: number) => InferenceProvider;
  modelInference?: (model: TrainingModel, timeoutMs: number) => InferenceProvider;
  /** Broker-grant authority seam; defaults to the injected subject capability over the container control socket. */
  grantAuthority?: () => Promise<InferenceGrantAuthority>;
  /** Trusted project composition. Registration is static; native factory runs only after preflight. */
  /** Runtime-composed native environment for records with setup, when no Spawnfile integration provides one. */
  prepareEnvironment?: StoredTrialOptions['prepareEnvironment'];
  /** Runtime-composed record preparations (for example a booted subject's moment) and the setup paths records may set. */
  preparations?: DatasetRegistry['preparations'];
  unlockedSetupPaths?: readonly string[];
  spawnfile?: SpawnfileCliIntegration;
}

export interface CliExecutionIdentityContext {
  /** Content identity of the frozen authored replacement; no optimizer bridge in comparison mode. */
  comparisonCandidateId?: string;
  /** Exact normalized optimizer bridge launch; absent for authored comparison. */
  bridge?: Readonly<{ command: string; cwd: string }>;
}

export interface SpawnfileCliIntegration {
  id: string;
  version: string;
  /** Native scratch path inside the launch environment; never an evaluator root. */
  subjectRoot?: string;
  /** Trusted immutable inference image + invocation-policy identity; omitted means ambient host execution. */
  readonly inferenceExecutionIdentity?: string;
  /** Existing canonical writable cache base; relative YAML directories resolve beneath it in this execution. */
  readonly judgeCacheRoot?: string;
  preparations?: DatasetRegistry['preparations'];
  unlockedSetupPaths?: readonly string[];
  /** Narrows explicitly selected editable files to their declared sections. Cannot unlock identity. */
  editPolicies?: Readonly<Record<string, EditPolicy>>;
  /** Resolved public optimizer and optional hard boundaries (max 50, each 1..500 characters).
   * YAML declarations must match; local configuration only, no execution. */
  trainingOptimizer?(context: SpawnfileTrainingContext): Promise<{
    method: 'gepa'; model: string; variants: number; keep: number; budget: { rounds: number }; boundaries?: string[];
  } | undefined>;
  /** Hash of immutable preparation/image/tool/evidence inputs; excludes credentials and generated state. */
  executionIdentity?: (context: CliExecutionIdentityContext) => string | Promise<string>;
  createAdapter(context: SpawnfileTrainingContext, options: { model: string; timeoutMs: number } & NativeTrialServices): SubjectAdapter;
  prepareEnvironment(paths: Parameters<NonNullable<StoredTrialOptions['prepareEnvironment']>>[0], signal: AbortSignal,
    trial: NativePreparationContext, context: SpawnfileTrainingContext, services: NativeTrialServices): ReturnType<NonNullable<StoredTrialOptions['prepareEnvironment']>>;
}

export interface InvocationIndex {
  schema: 'spawnfile.training.invocation.v1';
  /** Absent for existing completed invocations. Failure never releases sealed tests. */
  outcome?: 'failed';
  command: 'evaluate' | 'train';
  summaryRunId: string;
  phase: 'train' | 'test';
  candidateId: string;
  trialIds: string[];
  report: BlobReference;
  candidate: BlobReference;
  /** Immutable completed operator export; never exposed through optimizer blob access. */
  trainingExport?: { directory: string; markdown: string; json: string };
}

/** The canonical training-context receipt Spawnfile hands to the training CLI. */
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const text = z.string().min(1);
const source = z.object({ sourcePath: text, destinationPath: text, sha256: digest }).strict();
export const spawnfileTrainingContextSchema = z.object({ version: z.literal('spawnfile.training-context.v1'),
  producer: z.object({ package: z.literal('spawnfile'), version: text }).strict(),
  project: z.object({ root: text, manifest: text, sourceDigest: digest }).strict(),
  agent: z.object({ id: text, name: text, source: text, runtime: text, engine: text.nullable(),
    model: z.object({ provider: text, name: text, authMethod: text }).strict().nullable() }).strict(),
  sources: z.array(source).min(1).max(10000),
  documents: z.array(source.extend({ role: text }).strict()).max(128),
  skills: z.array(source.extend({ name: text, ref: text, requiresMcp: z.array(text) }).strict()).max(1000),
  resources: z.array(z.object({ id: text, kind: z.enum(['bundle', 'git', 'volume']), mount: text,
    mode: z.enum(['mutable', 'readonly']), sharing: z.enum(['per_agent', 'team']),
    definitionDigest: digest, pin: text.nullable() }).strict()).max(1000),
  requirements: z.object({ nativeCompilation: z.literal(true), isolatedPreparation: z.literal(true) }).strict(),
}).strict();
export type SpawnfileTrainingContext = z.infer<typeof spawnfileTrainingContextSchema>;
