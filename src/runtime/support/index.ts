// Registry-free runtime pieces for adapter-owned code. Nothing here loads an adapter.
export { ensureNoopolisRunId } from "../common.js";
export { RUNTIME_INSTALL_ROOT } from "../containerTypes.js";
export type { RuntimeTrainingHost, RuntimeTrainingJudgeOptions, RuntimeTrainingRunOptions } from "../trainingTypes.js";
export type { UsageRecord } from "../usageTypes.js";
