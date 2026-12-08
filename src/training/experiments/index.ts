export { runTrial } from './trials/index.js';
export type { TrialOutcome, TrialOptions, TrialReport, TrialPaths, PreparedTrial, TrialEvent } from './trials/index.js';
export { runStoredTrial } from './stored.js';
export type { StoredTrialOptions, NativePreparationContext } from './trials/index.js';
export { subjectStartupCapture, subjectStartupDiagnostic, writeOperatorCapture } from './trials/index.js';
export { trainAgent, type TrainingOptions, type TrainingReport } from './training/index.js';
export { partitionTraining } from './partition.js';
export { gapDecision, measureGap, selectCandidate, type GapDecision, type GapGateReport, type GapMeasurement } from './verifiers/index.js';
export { trialScore } from './training/index.js';
export { freezeCriteria } from './criteria.js';
export { trainingFeedback } from './training/index.js';
export { rescoreStoredTrial, type RescoreOptions, type RescoreReport } from './replay/index.js';
export * from './costs/index.js';

export { compareCandidates, type ComparisonOptions, type ComparisonReport } from "./comparison/index.js";

export { loadTrialSlots, trialConcurrency, slotPort, SlotPool, type SlotLease, type TrialSlot } from './concurrency/index.js';
export { regradeRecordedOutputs, regradeManifestSchema, REGRADE_SCHEMA, type RegradeManifest, type RegradeOptions, type RegradeReport, type RegradeCandidate, type RegradedOutput } from './replay/index.js';
export { readTrialEval, regradeTrialEval } from './replay/index.js';
