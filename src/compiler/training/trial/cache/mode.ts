/**
 * `reuse` replays an identical earlier trial when one is unclaimed by this run, and records every fresh one;
 * `fresh` never replays but still records (repeats that measure one prompt's stability); `off` does neither.
 */
export type TrialCacheMode = "reuse" | "fresh" | "off";
