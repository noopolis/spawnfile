/** Output seams every CLI command writes through. */
export interface CliStreams { stderr: (message: string) => void; stdout: (message: string) => void; }

export interface CliRenderEnvironment {
  ci: boolean;
  noColor: boolean;
  stdoutIsTty: boolean;
}
