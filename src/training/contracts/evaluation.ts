import type { AtomicRuntime, AtomicGradeResult } from '../graders/atomic/index.js';
import type { DecisionAccounting } from './grading.js';
import type { GradingRuntime, GradeResult } from '../graders/index.js';
import type { QuestionnaireResult } from '../questionnaire/index.js';
import type { CheckNode, EvaluatorDefinition, DataMap } from './dataset.js';
import type { JudgeCall, JudgeRoute, JudgeFailure, JudgeAttemptObservation } from './judging.js';
import type { Observation, ObservationCoverage, InferenceProvider, Usage, InferenceFailureKind, InferenceDiagnostic } from './execution.js';

export type { JudgeCall, CachedJudgment, JudgeCache, JudgeRoute, JudgeFailureCause, JudgeFailure, JudgeProtocolViolation, JudgeAttemptObservation } from './judging.js';
export { judgeFailureCauses } from './judging.js';

export type Verdict = 'pass' | 'fail' | 'unknown' | 'error' | 'skipped';
export type Finality = 'provisional' | 'final';
export interface EvidenceReference { kind: 'event' | 'artifact' | 'input' | 'output' | 'sidecar'; id: string; digest?: string }
export interface EvaluationResult {
  id?: string;
  status: Verdict;
  finality: Finality;
  reason: string;
  /** Set on every `error` a judge produces; absent on any other verdict. */
  judgeFailure?: JudgeFailure;
  score?: number;
  /** The graded artifact is observably missing from a closed, fully accounted execution: nothing was filed. */
  absent?: true;
  evidence: EvidenceReference[];
  /** Deterministic measurements over the referenced text bytes. */
  mechanicalEvidence?: { count?: number; found?: number; total?: number; missing?: string[] };
  children?: EvaluationResult[];
  grading?: GradeResult;
  atomicGrading?: AtomicGradeResult;
  /** Per-question answers of a questionnaire check, hidden ones included: evaluator evidence, never optimizer feedback. */
  questionnaire?: QuestionnaireResult;
  /** Infrastructure stopped atomic grading before extraction; no grade was produced. */
  atomicFailure?: { cause: 'acceptance-gate'; gateId: string };
  /** Paid grader attempts retained even when no grade was produced. */
  decisionAccounting?: DecisionAccounting;
  usage?: Usage[];
  judgeCalls?: JudgeCall[];
  cache?: { key: string; sourceCallId: string; sourceCalls?: JudgeCall[] };
}
export interface ArtifactSnapshot {
  name: string;
  checkpointId: string;
  digest: string;
  bytes: string;
  value: unknown;
  provenance: string;
  acceptedCallId?: string;
}
/** Authoritative subject-only returned turn totals; never reconstructed from observations. */
export interface SubjectUsageSnapshot {
  status: 'complete' | 'incomplete'; usage: Usage | null;
  /**
   * The subject execution closed completed, host-settled and stop-proven, whether or not every
   * token was accounted for. Absent means not attested (legacy capture or uncertain run). It certifies an
   * observed artifact absence; it never certifies usage, which only `status` does.
   */
  settled?: boolean;
}
export interface EvaluationSnapshot {
  trialId: string;
  recordId: string;
  closed: boolean;
  /** Missing in legacy captures means unknown, never zero cost. */
  subjectUsage?: SubjectUsageSnapshot;
  events: readonly Observation[];
  coverage: readonly ObservationCoverage[];
  artifacts: Readonly<Record<string, ArtifactSnapshot>>;
  output: string;
  inputFiles: Readonly<Record<string, string>>;
  context: Readonly<DataMap>;
}
export interface EmbeddingProvider {
  id: string;
  version: string;
  embed(texts: readonly string[], model: string, signal?: AbortSignal): Promise<{
    vectors: number[][]; usage: Usage | null;
  }>;
}
export interface EvaluationContext {
  snapshot: EvaluationSnapshot;
  results: Readonly<Record<string, EvaluationResult>>;
  scores: Readonly<Record<string, WeightedScore>>;
  judges: Readonly<Record<string, JudgeRoute>>;
  embeddings: Readonly<Record<string, EmbeddingProvider>>;
  /** Host-built grader routes keyed by resolved grader filename. */
  graders?: Readonly<Record<string, GradingRuntime | AtomicRuntime>>;
  /** Engine-owned nested gate execution against the same immutable trial snapshot. */
  evaluateCheck?: (check: CheckNode, artifact?: ArtifactSnapshot) => Promise<EvaluationResult>;
  /** Artifact whose acceptance a nested grader gate must establish. */
  gradedArtifact?: ArtifactSnapshot;
  /** The host confines sidecars to protected evaluator resources. */
  readText: (path: string) => Promise<string>;
  /** Trusted host sink, awaited before accepting a judgment or making its one permitted repair. */
  observeJudgeAttempt?: (attempt: JudgeAttemptObservation) => void | Promise<void>;
  /** Trusted persisted measurement sink; never receives prompt text or judge reasons. */
  observeMeasurement?: (measurement: EvaluationMeasurement) => void | Promise<void>;
  signal?: AbortSignal;
  /** Maximum slotted (inference-capable) stage checks in flight; built-in mechanical checks take no slot. Defaults to 2. */
  checkConcurrency?: number;
}
export interface EvaluationMeasurement {
  stageId: string;
  criterionId: string;
  kind: 'criterion' | 'gate' | 'score';
  status: Verdict;
  score: number | null;
  weight?: number;
  weightedContribution?: number | null;
  /** Named cause of an errored judge criterion; the weight still counts against the denominator. */
  judgeFailure?: JudgeFailure;
}
export interface RegisteredEvaluator {
  definition: EvaluatorDefinition;
  evaluate(check: CheckNode, context: EvaluationContext): Promise<EvaluationResult>;
  /**
   * Opt-in stage concurrency. Declare only when the result never reads context.results or
   * context.scores; return the stateful resources it uses (for example a judge cache).
   * Checks sharing a resource never overlap. Results and measurements still commit in order.
   */
  concurrency?(check: CheckNode, context: EvaluationContext): readonly object[] | undefined;
}
export type EvaluationRegistry = Readonly<Record<string, RegisteredEvaluator>>;
export interface WeightedScore {
  finality: Finality;
  lower: number;
  upper: number;
  assessedWeight: number;
  missingWeight: number;
}
export interface StageEvaluation {
  id: string;
  checks: EvaluationResult[];
  gate: EvaluationResult;
  score?: WeightedScore;
  /** Authored relative weights; normalize against the complete declared denominator. */
  weights?: Record<string, number>;
}
export interface PlanEvaluation {
  status: Verdict;
  stages: StageEvaluation[];
  checks: Record<string, EvaluationResult>;
  scores: Record<string, WeightedScore>;
  judgeCalls?: JudgeCall[];
}
