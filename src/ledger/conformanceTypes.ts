/** Shared conformance report shapes, kept apart so checkers and emitters can name them without importing the harness. */
export interface ConformanceFixtureSource {
  /** JSONL text for this source. In synthetic mode this is seeded fixture text, not a live emitter invocation. */
  jsonl: string;
  name: string;
}

export interface ConformancePayloadMinimum {
  requiredKeys: string[];
  type: string;
}

export interface ConformanceIssue {
  line?: number;
  message: string;
  source: string;
}

export interface ConformanceReport {
  eventCount: number;
  issues: ConformanceIssue[];
  ok: boolean;
}
