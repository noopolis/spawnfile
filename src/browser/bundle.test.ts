import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";
import { describe, expect, it } from "vitest";

import { pilotFiles, say, set } from "./pilot.test-helper.js";

const entry = fileURLToPath(new URL("./index.ts", import.meta.url));

describe("spawnfile/browser bundle", () => {
  it("bundles for the browser platform with no Node built-ins and runs", async () => {
    const result = await build({
      bundle: true, entryPoints: [entry], format: "esm", logLevel: "silent", metafile: true,
      platform: "browser", target: "es2022", write: false
    });
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    const inputs = Object.keys(result.metafile.inputs);
    expect(inputs.filter((input) => input.startsWith("node:"))).toEqual([]);
    // The bundle must stay clear of the Node-only areas of the package.
    expect(inputs.filter((input) => /src\/(filesystem|cli|deployment|runtime\/(?!scheduleUtils))/u.test(input))).toEqual([]);
    const code = result.outputFiles[0].text;
    expect(code).not.toMatch(/from\s*["']node:|require\(["'](node:|fs|path|crypto)/u);

    const directory = await mkdtemp(join(tmpdir(), "spawnfile-browser-bundle-"));
    try {
      const bundlePath = join(directory, "browser.mjs");
      await writeFile(bundlePath, code);
      const bundled = await import(pathToFileURL(bundlePath).href) as typeof import("./index.js");
      const organization = bundled.createBrowserOrganization(pilotFiles([
        { agent: "mara", choices: [say("floor", "hello")], id: "hello", tick: 0 },
        { agent: "kit", choices: [set("printed", 1)], id: "print", tick: 0 }
      ]), { seed: "bundle" });
      expect(organization.agentIds).toEqual(["ivy", "kit", "mara"]);
      const step = organization.step(0);
      expect(step.messages).toMatchObject([{ status: "delivered" }]);
      expect(step.actions).toMatchObject([{ actor: "kit", principal_id: "agent:kit" }]);
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });
});
