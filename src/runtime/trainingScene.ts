import { runSceneFile, type SceneRunSummary } from "../training/index.js";
import { SpawnfileError } from "../shared/index.js";
import { runtimeTrainingRegistrations } from "./trainingSelection.js";
import type { RuntimeTrainingSceneAgentsOptions } from "./trainingTypes.js";

export interface RuntimeSceneRunOptions extends RuntimeTrainingSceneAgentsOptions {
  readonly runtime: string;
  readonly file: string;
  readonly out: string;
  readonly days: number;
  readonly seed: number;
  readonly maxTokens: number;
  readonly log?: (line: string) => void;
}

/** Runs one scene file with the selected runtime's native scene agents, then grades and replays it. */
export const runRuntimeScene = async (options: RuntimeSceneRunOptions): Promise<SceneRunSummary> => {
  const registration = (await runtimeTrainingRegistrations()).find((entry) => entry.name === options.runtime);
  const open = registration?.training?.sceneAgents;
  if (open === undefined) throw new SpawnfileError("validation_error", `Runtime ${options.runtime} cannot run training scenes`);
  const port = await open({ command: options.command, root: options.root, runId: options.runId, endpoint: options.endpoint, keyEnv: options.keyEnv });
  return runSceneFile(port, { file: options.file, out: options.out, days: options.days, seed: options.seed, maxTokens: options.maxTokens,
    ...(options.log === undefined ? {} : { log: options.log }) });
};
