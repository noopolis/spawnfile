import type { Command } from "commander";

import { SpawnfileError } from "../shared/index.js";
import { resumedMomentDatasets, withLoweredDatasets } from "../compiler/training/moments.js";
import type { CliHandlers } from "./cliHandlers.js";
import type { CliStreams } from "./cliTypes.js";
import { requireLiveTraining } from "../runtime/trainingSelection.js";
import { parseTrainingRunControls } from "./trainingRun.js";

const forwarded = ["train", "validation", "test", "editable", "resource", "judge", "judge-citation-repairs", "validation-group", "optimizer-model",
  "bridge-command", "out", "max-trials", "max-proposals", "seed", "timeout-ms", "experiment-timeout-ms", "trial-timeout-ms", "view", "cost-config", "concurrency"] as const;
const repeated = new Set(["editable", "resource", "judge", "judge-citation-repairs", "validation-group"]);
const key = (name: string): string => name.replace(/-([a-z])/gu, (_, letter: string) => letter.toUpperCase());

export const registerTrainCommand = (
  program: Command,
  handlers: CliHandlers,
  streams: CliStreams,
  packageVersion: string,
  setExitCode: (code: number) => void,
  signal?: AbortSignal
): void => {
  const command = program.command("train")
    .description("Plan, rewind, or train one canonical agent through its declared training inputs")
    .argument("[path]", "Canonical project directory or Spawnfile path", process.cwd())
    .option("--agent <id>", "Canonical agent id or unambiguous short name (inferred for one agent)")
    .option("--auth-profile <name>", "Auth profile for the selected runtime's live training")
    .option("--plan", "Print the resolved training authoring plan without executing training")
    .option("--materialize <example>", "Rewind an authored example into --out without running training")
    .option("--history <directory>", "Local recorded history for --materialize")
    .option("--dry-run", "Validate and estimate without compiling, authenticating or starting models")
    .option("--resume", "Resume the exact persisted training experiment in --out")
    .option("--regrade <file>", "Regrade a .eval offline, add --train for configured criteria, or grade a recorded-output manifest")
    .option("--trial-cache <mode>", "reuse (default): replay identical earlier trials and judgments; fresh: run every trial again (stability repeats), still recording; off: neither")
    .option("--cache-dir <directory>", "Trial and judgment cache kept across runs (default ~/.spawnfile/training-cache)")
    .option("--judge-concurrency <n>", "Warm judge containers per judge, booted only when all are busy (1..8, default 4)")
    .option("--scene", "Treat the input as a scene file: run its days with Daimon native agents, grade and replay into --out")
    .option("--days <n>", "Scene days to run (default 1)")
    .option("--max-tokens <n>", "Scene token budget; the run stops past it (default 3000000)")
    .option("--scene-runtime <name>", "Runtime whose native agents play the scene (default daimon)")
    .option("--scene-host <command>", "Command that starts that runtime's one-agent host (default daimon-runtime)")
    .option("--model-endpoint <url>", "OpenAI-compatible endpoint the scene agents call")
    .option("--model-key-env <name>", "Environment variable holding that endpoint's key (default SCENE_MODEL_KEY)")
    .option("--realm-lock <mode>", "wait (default): queue behind another run on the same auth profile; fail: refuse at once");
  for (const name of forwarded) {
    const flag = `--${name} <value>`;
    if (repeated.has(name)) command.option(flag, `Training ${name}; repeatable`, (value: string, previous: string[]) => [...previous, value], []);
    else command.option(flag, name === "out" ? "Output directory for training or moment materialization" : `Training ${name}`);
  }
  command.action(async (inputPath: string, options: Record<string, string | string[] | boolean | undefined>) => {
    const controls = parseTrainingRunControls(options);
    if (options.scene === true) {
      if (typeof options.out !== "string" || typeof options.modelEndpoint !== "string") throw new SpawnfileError("validation_error", "--scene requires --out and --model-endpoint");
      const count = (value: unknown, fallback: number): number => {
        const parsed = typeof value === "string" ? Number(value) : fallback;
        if (!Number.isSafeInteger(parsed) || parsed < 0) throw new SpawnfileError("validation_error", "--days, --seed and --max-tokens must be non-negative integers");
        return parsed;
      };
      setExitCode(await handlers.runTrainingScene({ file: inputPath, out: options.out, days: count(options.days, 1), seed: count(options.seed, 1),
        maxTokens: count(options.maxTokens, 3_000_000), runtime: (options.sceneRuntime as string | undefined) ?? "daimon",
        command: (options.sceneHost as string | undefined) ?? "daimon-runtime",
        endpoint: options.modelEndpoint, keyEnv: (options.modelKeyEnv as string | undefined) ?? "SCENE_MODEL_KEY", streams }));
      return;
    }
    if (typeof options.regrade === "string") {
      if (typeof options.out !== "string") throw new SpawnfileError("validation_error", "--regrade requires --out");
      const concurrency = typeof options.concurrency === "string" ? Number(options.concurrency) : undefined;
      if (concurrency !== undefined && (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 16)) throw new SpawnfileError("validation_error", "--concurrency for --regrade must be an integer from 1 to 16");
      const train = options.train as string | undefined;
      const judges = options.judge as string[], citationRepairs = options.judgeCitationRepairs as string[];
      if (train && !options.regrade.endsWith(".eval")) throw new SpawnfileError("validation_error", "--train with --regrade requires a .eval file");
      if ((judges.length || citationRepairs.length) && !train) throw new SpawnfileError("validation_error", "Regrade judge flags require --train");
      setExitCode(await handlers.runTrainingRegrade({ manifest: options.regrade, out: options.out, train, judges, citationRepairs,
        authProfile: options.authProfile as string | undefined, ...(concurrency === undefined ? {} : { concurrency }), controls, streams, signal }));
      return;
    }
    if (typeof options.materialize === "string") {
      if (options.plan === true) {
        throw new SpawnfileError("validation_error", "--materialize and --plan are mutually exclusive");
      }
      if (typeof options.out !== "string") {
        throw new SpawnfileError("validation_error", "--materialize requires --out");
      }
      const project = await handlers.loadTrainingProject(inputPath);
      const plan = handlers.resolveTrainingPlan(project, options.agent as string | undefined, packageVersion);
      const moment = await handlers.materializeTrainingMoment({ plan, project, example: options.materialize,
        historyDir: options.history as string | undefined, out: options.out });
      if (moment.status === "refused") {
        streams.stderr(`error: Moment refused: ${moment.inputs.filter((input) => input.refusal !== null).length} input refusal(s), ${moment.leakCheck.findings} leak finding(s); see moment.json in --out`);
        setExitCode(1);
      } else {
        streams.stdout(JSON.stringify(moment, null, 2));
        setExitCode(0);
      }
      return;
    }
    if (options.history !== undefined) {
      throw new SpawnfileError("validation_error", "--history requires --materialize");
    }
    if (options.plan === true) {
      const plan = await handlers.createTrainingPlan(inputPath, {
        agent: options.agent as string | undefined, packageVersion
      });
      streams.stdout(JSON.stringify(plan, null, 2));
      setExitCode(0);
      return;
    }
    for (const name of ["timeout-ms", "experiment-timeout-ms", "trial-timeout-ms"]) {
      const value = options[key(name)], maximum = name === "trial-timeout-ms" ? 86_400_000 : 604_800_000;
      if (value !== undefined && (!/^\d+$/u.test(String(value)) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > maximum)) {
        throw new SpawnfileError("validation_error", `--${name} must be an integer from 1 to ${maximum}`);
      }
    }
    const args: string[] = [];
    for (const name of forwarded) {
      const value = options[key(name)];
      if (typeof value === "string") args.push(`--${name}`, value);
      else if (Array.isArray(value)) for (const item of value) args.push(`--${name}`, item);
    }
    if (options.dryRun === true) args.push("--dry-run");
    if (options.resume === true) args.push("--resume");
    const project = await handlers.loadTrainingProject(inputPath);
    const plan = handlers.resolveTrainingPlan(project, options.agent as string | undefined, packageVersion);
    const timeout = Number(options.experimentTimeoutMs ?? options.timeoutMs ?? plan.deadlines?.experiment_ms ?? 43_200_000);
    if (options.experimentTimeoutMs === undefined && options.timeoutMs === undefined) args.push("--experiment-timeout-ms", String(timeout));
    if (options.trialTimeoutMs === undefined && plan.deadlines?.trial_ms !== undefined) args.push("--trial-timeout-ms", String(plan.deadlines.trial_ms));
    const lowered = plan.targets.length > 0 ? await handlers.lowerTrainingExecution({ project, plan, args }) : undefined;
    if (lowered && options.dryRun === true) {
      streams.stdout(JSON.stringify(lowered.execution, null, 2));
      setExitCode(0);
      return;
    }
    if (!lowered && typeof options.train !== "string") {
      throw new SpawnfileError("validation_error", `Agent ${plan.agent.id} has no executable training targets; supply --train`);
    }
    if (!lowered && options.dryRun !== true && typeof options.out !== "string") {
      throw new SpawnfileError("validation_error", "Actual training requires --out when no training targets are declared");
    }
    const context = await handlers.createTrainingContext(inputPath, { agent: plan.agent.id, packageVersion });
    if (options.dryRun !== true) await requireLiveTraining(context.agent.runtime, context.agent.id);
    if (lowered) await handlers.allocateTrainingOutputParent(lowered.execution.output);
    // Authored moments become one executable dataset per role; a resume reuses the persisted lowering.
    if (lowered && options.dryRun !== true && ["train", "validation", "test"].some((role) => options[role] !== undefined)) {
      throw new SpawnfileError("validation_error", "Authored training lowers its declared datasets; --train, --validation and --test do not apply");
    }
    const executable = lowered && options.dryRun !== true
      ? withLoweredDatasets(lowered.execution.args, options.resume === true
        ? resumedMomentDatasets(lowered.execution.output, plan)
        : await handlers.lowerTrainingMoments({ project, plan, out: lowered.execution.output }))
      : lowered?.execution.args ?? args;
    setExitCode(await handlers.runTraining({ context, args: executable,
      authProfile: options.authProfile as string | undefined, controls,
      dryRun: options.dryRun === true,
      timeoutMs: timeout + 5000, streams, signal }));
  });
};
