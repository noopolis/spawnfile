import type { NativeTrainingDriver, RuntimeTrainingCapability } from "./trainingTypes.js";

export type { NativeTrainingDriver, NativeTrainingInstance, NativeTrainingReply, NativeTrainingTurn } from "./trainingTypes.js";

/** Use the ordinary compiled agent and shared grader with a harness-owned native driver. */
export function nativeTrainingCapability(
  runtime: string, loadDriver: () => Promise<NativeTrainingDriver>
): RuntimeTrainingCapability {
  return {
    adapterId: runtime,
    subject: async () => ({
      create() { throw new Error(`Train ${runtime} through spawnfile train with a selected project`); }
    }),
    run: async options => options.host.runNativeTraining(runtime, await loadDriver(), options)
  };
}
