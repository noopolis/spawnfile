import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { buildCompiledProject, buildProject } from "../compiler/buildProject.js";
import { compileProject } from "../compiler/compileProject.js";
import { initProject } from "../compiler/initProject.js";
import { createDockerRunInvocation, runDockerContainer } from "../compiler/runProject.js";
import { executeDockerRunWithSupportCleanup } from "../compiler/runProjectLifecycle.js";
import { invokeTrainingCore } from "./trainingCoreInvoker.js";
import type { RuntimeTrainingHost } from "./trainingTypes.js";

/** The Spawnfile services every training, judge and login hook receives as `options.host`. */
export const runtimeTrainingHost: RuntimeTrainingHost = {
  compileProject: (manifestPath, options) => compileProject(manifestPath, options),
  buildCompiledProject: (manifestPath, compiled, options) => buildCompiledProject(manifestPath, compiled, options),
  createDockerRunInvocation: (compiled, image, options) => createDockerRunInvocation(compiled, image, options),
  runDockerInvocation: async (invocation) => { await executeDockerRunWithSupportCleanup(invocation, runDockerContainer); },
  buildRuntimeImage: async (runtime) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "spawnfile-login-"));
    try {
      await initProject({ directory, runtime });
      return (await buildProject(directory, { imageTag: `spawnfile-login-${runtime}` })).imageTag;
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
  invokeTrainingCore: (argv, io, dependencies) => invokeTrainingCore(argv, io, dependencies),
  runNativeTraining: async (runtime, driver, options) =>
    (await import("./nativeTrainingRun.js")).runNativeTraining(runtime, driver, options)
};
