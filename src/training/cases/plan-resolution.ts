import type { DatasetRegistry } from '../contracts/dataset.js';

export interface PlanResolution {
  registry: DatasetRegistry;
  sourceName?: string;
  resolvingGrader?: boolean;
  versions: Record<string, string>;
  artifacts?: ReadonlySet<string>;
  criterionFileDigests?: Record<string, string>;
  criterionFiles?: Map<string, Uint8Array>;
  questionnaireCalls?: Record<string, Record<string, number>>;
  readCriterionFile?: (path: string) => string | Uint8Array;
}
