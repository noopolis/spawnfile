import { getRuntimeAdapter } from "../runtime/registry.js";
import { requireMoltnetWiring } from "../runtime/wiringSelection.js";

import type { ResolvedAgentSurfaces } from "./types.js";

export const assertRuntimeSupportsAgentSurfaces = (
  runtimeName: string,
  surfaces: ResolvedAgentSurfaces | undefined,
  nodeName: string
): void => {
  const adapter = getRuntimeAdapter(runtimeName);
  if (surfaces?.moltnet?.length) requireMoltnetWiring(runtimeName, nodeName);

  try {
    adapter.assertSupportedSurfaces?.(surfaces);
  } catch (error) {
    if (error instanceof Error) {
      error.message = `${error.message} on ${nodeName}`;
    }
    throw error;
  }
};
