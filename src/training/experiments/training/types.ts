import type { TrainingScoring, TrainingSelection } from '../../contracts/training-config.js';
import type { TrialSlot } from '../../contracts/trial-slot.js';
import type { CandidateManifest } from '../../candidates/index.js';
import type { ResolvedDataset } from '../../contracts/dataset.js';
import type { InferenceProvider } from '../../contracts/execution.js';
import type { DspyOptimizationOptions } from '../../optimization/index.js';
import type { StoredTrialOptions } from '../trials/types.js';
import type { TrainingCriticOptions } from '../../critic/index.js';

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
