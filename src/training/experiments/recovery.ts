import { isDeepStrictEqual } from 'node:util';
import type { EvaluationResult } from '../contracts/evaluation.js';
import type { ResolvedDataset } from '../contracts/dataset.js';
import { capturedTrial } from './replay/index.js';
import { publishStoredEval } from './replay/index.js';
import { rescoreStoredTrial } from './replay/index.js';
import { type RescoreReport } from './replay/index.js';
import type { StoredTrialOptions } from './trials/index.js';
import type { TrialReport } from './trials/index.js';
import type { TrainingScoring, TrainingSelection } from '../contracts/training-config.js';
import type { TrialSlot } from '../contracts/trial-slot.js';
import type { CandidateManifest } from '../candidates/index.js';
import type { InferenceProvider } from '../contracts/execution.js';
import type { DspyOptimizationOptions } from '../optimization/index.js';
import type { TrainingCriticOptions } from '../critic/index.js';

export interface TrainingOptions {
  trialRetries?: number;
  testRepeats?: number;
  /** Fresh trials per validation case and candidate; the search receives their mean. */
  validationRepeats?: number;
  scoring?: TrainingScoring;
  concurrency?: number;
  slotsFile?: string;
  slots?: readonly TrialSlot[];
  id: string;
  baseline: CandidateManifest;
  train: ResolvedDataset;
  validation?: ResolvedDataset;
  validationGroups?: readonly string[];
  test: ResolvedDataset;
  native: Omit<StoredTrialOptions, 'id' | 'phase' | 'record' | 'candidate' | 'datasetDigest' | 'datasetId' | 'planDigest'>;
  inference: { provider: InferenceProvider; model: string };
  bridge: DspyOptimizationOptions['bridge'];
  budget: DspyOptimizationOptions['budget'];
  proposal?: DspyOptimizationOptions['proposal'];
  search?: DspyOptimizationOptions['search'];
  checkpoint?: { directory: string; resume: boolean; identity: string; maxRecoveryAttempts?: number;
    fork?: NonNullable<DspyOptimizationOptions['checkpoint']>['fork'] & { trainingDigest: string; trainingIdentity: string; receiptDigest: string } };
  seed?: number;
  /** The prompt critic gate; without it the search's own choice is selected. */
  critic?: TrainingCriticOptions;
  /** Declared thresholds on what the optimizer could not see; a candidate past them is removed from selection. */
  selection?: TrainingSelection;
  signal?: AbortSignal;
  onProgress?: (event: { type: string; payload: unknown }) => Promise<void>;
}

const retryable = new Set(['quota', 'transport', 'unavailable', 'timeout', 'cancelled', 'invalid-response']);
function transientJudgeFailure(check: EvaluationResult): boolean {
  if (check.children?.length) return check.children.filter(child => child.status === 'error').every(transientJudgeFailure);
  const last = check.judgeCalls?.at(-1);
  return last?.outcome === 'generation-error' && retryable.has(last.failureKind ?? 'unknown');
}

/** Only a completed native capture with failed final measurement is eligible. */
export async function recoverMeasurement(input: {
  options: Pick<TrainingOptions, 'baseline' | 'native'>;
  dataset: ResolvedDataset;
  report: TrialReport;
  previous?: RescoreReport;
  evaluation: StoredTrialOptions['evaluation'];
  signal?: AbortSignal;
  pendingRescoreId?: string;
  reserve(): Promise<string>;
}): Promise<RescoreReport | undefined> {
  const { report, options } = input;
  let previous = input.previous;
  if (input.pendingRescoreId && input.pendingRescoreId !== previous?.id) {
    const replay = await options.native.store.readReplay(report.id, { audience: 'evaluator',
      phase: report.phase === 'train' ? 'training' : report.phase, frozenCandidateIds: [options.baseline.id, report.candidateId] });
    const settled = replay.evaluations.find(entry => entry.id === input.pendingRescoreId)?.report;
    if (settled) previous = settled as RescoreReport;
  }
  if (previous?.status === 'pass' || previous?.status === 'fail') return previous;
  if (report.status === 'pass' || report.status === 'fail') return undefined;
  if (report.execution !== 'completed' || report.hostWork !== 'settled' || report.stop?.state !== 'acknowledged') {
    throw new Error(`Cannot resume incomplete native capture ${report.id}; no successful execution or cleanup may be assumed`);
  }
  if (report.status !== 'error' || report.evaluation.status !== 'error') {
    throw new Error(`Cannot resume ${report.status} measurement; missing evidence is not an inference retry`);
  }
  const errors = Object.values((previous ?? report).evaluation.checks).filter(check => check.status === 'error');
  if (!errors.length || !errors.every(transientJudgeFailure)) throw new Error('Measurement recovery requires classified transient judge failures');
  const id = await input.reserve();
  return rescoreStoredTrial({ store: options.native.store, runId: report.id,
    access: { audience: 'evaluator', phase: report.phase === 'train' ? 'training' : report.phase,
      ...(report.phase === 'test' ? { frozenCandidateIds: [options.baseline.id, report.candidateId] } : {}) },
    id, dataset: input.dataset, registry: options.native.registry,
    evaluation: input.evaluation, signal: input.signal });
}

/** Restore only an integrity-checked terminal report; pending work is never presumed stopped. */
export async function recoverStoredReport(options: Pick<TrainingOptions, 'baseline' | 'native'>, id: string, phase: TrialReport['phase'], candidateId: string,
  expected?: TrialReport): Promise<TrialReport> {
  const replay = await options.native.store.readReplay(id, { audience: 'evaluator', phase: phase === 'train' ? 'training' : phase,
    ...(phase === 'test' ? { frozenCandidateIds: [options.baseline.id, candidateId] } : {}) });
  const { report } = capturedTrial(replay);
  if (report.candidateId !== candidateId || report.phase !== phase || report.hostWork !== 'settled'
      || report.stop?.state !== 'acknowledged' || report.stop.quiescence !== 'confirmed') {
    throw new Error(`Pending native trial ${id} lacks verified terminal execution and shutdown; recovery is blocked`);
  }
  if (expected && !isDeepStrictEqual(report, JSON.parse(JSON.stringify(expected)))) throw new Error('Cached native report differs from immutable trial evidence');
  if (report.evalFile) await publishStoredEval(options.native.storeRoot, replay, true);
  return report;
}
