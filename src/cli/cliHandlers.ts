import type {
  importClaudeCodeAuth,
  importCodexAuth,
  importEnvFile,
  importGrokAuth,
  initializeTargetSecretSourceLifecycle,
  provisionCredentials,
  requireAuthProfile
} from "../auth/index.js";
import type {
  addAgentProject,
  addProjectModelFallback,
  addProjectSurface,
  addSubagentProject,
  addTeamProject,
  allocateTrainingOutputParent,
  buildCompilePlan,
  buildOrganizationView,
  buildProject,
  buildUpReceipt,
  clearProjectModelFallbacks,
  compileProject,
  createTrainingContext,
  createTrainingPlan,
  initProject,
  listInitTemplates,
  loadTrainingProject,
  lowerTrainingExecution,
  lowerTrainingMoments,
  materializeTrainingMoment,
  publishProject,
  removeProjectSurface,
  resolveTrainingPlan,
  runProject,
  setProjectPrimaryModel,
  setProjectRuntime,
  setProjectSurfaceAccess,
  showProjectSurfaces,
  syncProjectAuth,
  upProject
} from "../compiler/index.js";
import type { devStopProject, devUpProject } from "../dev/index.js";
import type { consumeImageUp } from "../distribution/index.js";
import type {
  createDockerProbeGateway,
  downDeployment,
  exportRunArtifacts,
  inspectDockerDeployment,
  listDeploymentRecords,
  listHomeDeploymentRecords
} from "../deployment/index.js";
import type { listRuntimeAdapters } from "../runtime/index.js";
import type { loginTrainingRealm } from "./trainingBooted.js";
import type { runTraining } from "./trainingExecution.js";
import type { runTrainingRegrade } from "./trainingRegrade.js";
import type { runTrainingScene } from "./trainingScene.js";
import type { CliRenderEnvironment, CliStreams } from "./cliTypes.js";

/** Every injectable command implementation and the options `runCli` normalizes. */
export interface CliHandlers {
  createTrainingContext: typeof createTrainingContext;
  createTrainingPlan: typeof createTrainingPlan;
  lowerTrainingExecution: typeof lowerTrainingExecution; lowerTrainingMoments: typeof lowerTrainingMoments; allocateTrainingOutputParent: typeof allocateTrainingOutputParent;
  loadTrainingProject: typeof loadTrainingProject; resolveTrainingPlan: typeof resolveTrainingPlan;
  materializeTrainingMoment: typeof materializeTrainingMoment;
  runTraining: typeof runTraining;
  runTrainingRegrade: typeof runTrainingRegrade;
  runTrainingScene: typeof runTrainingScene;
  buildCompilePlan: typeof buildCompilePlan; buildOrganizationView: typeof buildOrganizationView;
  buildProject: typeof buildProject; compileProject: typeof compileProject;
  publishProject: typeof publishProject;
  addAgentProject: typeof addAgentProject; addProjectModelFallback: typeof addProjectModelFallback;
  addProjectSurface: typeof addProjectSurface; addSubagentProject: typeof addSubagentProject;
  addTeamProject: typeof addTeamProject; clearProjectModelFallbacks: typeof clearProjectModelFallbacks;
  importClaudeCodeAuth: typeof importClaudeCodeAuth; importCodexAuth: typeof importCodexAuth;
  importGrokAuth: typeof importGrokAuth; loginSubscriptionRealm: typeof loginTrainingRealm;
  importEnvFile: typeof importEnvFile; initProject: typeof initProject;
  listInitTemplates: typeof listInitTemplates;
  initializeTargetSecretSourceLifecycle: typeof initializeTargetSecretSourceLifecycle;
  provisionCredentials: typeof provisionCredentials;
  exportRunArtifacts: typeof exportRunArtifacts;
  downDeployment: typeof downDeployment;
  createDockerProbeGateway: typeof createDockerProbeGateway;
  inspectDockerDeployment: typeof inspectDockerDeployment;
  listDeploymentRecords: typeof listDeploymentRecords;
  listHomeDeploymentRecords: typeof listHomeDeploymentRecords;
  listRuntimeAdapters: typeof listRuntimeAdapters; removeProjectSurface: typeof removeProjectSurface;
  requireAuthProfile: typeof requireAuthProfile; runProject: typeof runProject;
  upProject: typeof upProject; buildUpReceipt: typeof buildUpReceipt;
  consumeImageUp: typeof consumeImageUp;
  devStopProject: typeof devStopProject;
  devUpProject: typeof devUpProject;
  setProjectPrimaryModel: typeof setProjectPrimaryModel; setProjectRuntime: typeof setProjectRuntime;
  setProjectSurfaceAccess: typeof setProjectSurfaceAccess; showProjectSurfaces: typeof showProjectSurfaces;
  syncProjectAuth: typeof syncProjectAuth;
}

export interface RunCliOptions {
  adapterCwd?: string;
  handlers?: Partial<CliHandlers>; renderEnvironment?: CliRenderEnvironment; stdin?: AsyncIterable<unknown>; streams?: CliStreams; signal?: AbortSignal;
}

export type NormalizedRunCliOptions = Required<Omit<RunCliOptions, "signal" | "adapterCwd">>
  & Pick<RunCliOptions, "signal" | "adapterCwd">;
