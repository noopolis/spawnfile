import { describe, expect, it } from "vitest";

import { runRuntimeScene } from "./trainingScene.js";

describe("runtime scene composition", () => {
  it("refuses a runtime without scene agents", async () => {
    await expect(runRuntimeScene({ runtime: "no-such-runtime", command: ["x"], root: "/tmp/x", runId: "r", endpoint: { baseUrl: "u", compatibility: "openai" },
      keyEnv: "K", file: "f", out: "o", days: 1, seed: 1, maxTokens: 1 })).rejects.toThrow("Runtime no-such-runtime cannot run training scenes");
  });
});
