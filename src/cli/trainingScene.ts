import path from "node:path";

import { runRuntimeScene } from "../runtime/trainingScene.js";
import { SpawnfileError } from "../shared/index.js";
import type { CliStreams } from "./cliTypes.js";

export interface RunTrainingSceneOptions {
  file: string;
  out: string;
  days: number;
  seed: number;
  maxTokens: number;
  runtime: string;
  command: string;
  endpoint: string;
  keyEnv: string;
  streams: CliStreams;
}

/** Runs one scene file with a runtime's native agents, then grades and replays it into --out. */
export const runTrainingScene = async (options: RunTrainingSceneOptions): Promise<number> => {
  if (!process.env[options.keyEnv]) throw new SpawnfileError("validation_error", `--scene needs the endpoint key in ${options.keyEnv}`);
  const summary = await runRuntimeScene({
    runtime: options.runtime, command: options.command.split(/\s+/u).filter(Boolean), root: path.resolve(options.out, "agents"),
    runId: `scene-${options.seed}-${Date.now()}`, endpoint: { baseUrl: options.endpoint, compatibility: "openai" }, keyEnv: options.keyEnv,
    file: options.file, out: options.out, days: options.days, seed: options.seed, maxTokens: options.maxTokens,
    log: (line) => options.streams.stdout(line)
  });
  options.streams.stdout(JSON.stringify(summary));
  return summary.status === "completed" ? 0 : 3;
};
