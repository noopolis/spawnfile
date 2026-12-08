import type { ResolvedAuthProfile } from "../auth/types.js";
import type { ImageCredentialUidOptions } from "../runtime/registry.js";
import type { DockerCommandRunner } from "./dockerRunner.js";

export interface ConsumeImageUpOptions extends ImageCredentialUidOptions {
  authProfile?: ResolvedAuthProfile | null;
  authValues?: Record<string, string>;
  authProfileName?: string | null;
  deploymentName?: string;
  /** Caller owns the home lock across drain and swap; never set this without holding it. */
  deploymentLockHeld?: boolean;
  dockerCommand?: string;
  dockerContext?: string;
  dockerHost?: string;
  envFileEnv?: Record<string, string>;
  envFilePath?: string | null;
  pull?: boolean;
  runDocker?: DockerCommandRunner;
  now?: () => Date;
}
