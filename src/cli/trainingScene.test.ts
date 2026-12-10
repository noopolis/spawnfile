import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { runCli } from "./runCli.js";
import { runTrainingScene } from "./trainingScene.js";

const SCENE = `
scene: tiny
setting: { city: Berlin, area: Mitte, place: a room }
premise: A room.
clock: { start: "2025-01-01 09:00", turn_minutes: 10, day_end: "09:30", nights: none }
director: { model: opus }
judge: { model: opus }
places: { room: {} }
cast:
  a: { model: sonnet, persona: First., start: room }
  b: { model: sonnet, persona: Second., start: room }
schedule:
  - { at: "09:00", scene: Opening }
`;

/** Answers every wake with the same reply, like a native host with a quiet model. */
const HOST = `
const fs = require('node:fs'); const readline = require('node:readline');
const config = JSON.parse(fs.readFileSync(process.argv[process.argv.indexOf('--config') + 1], 'utf8'));
console.log(JSON.stringify({ op: 'ready', agentId: config.agent.id }));
readline.createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line);
  console.log(JSON.stringify({ id: request.id, ok: true, text: config.agent.id === 'director' ? '{"end":true}' : '', durationMs: 1 }));
  if (request.op === 'stop') process.exit(0);
});`;

const folders: string[] = [];
afterEach(async () => { await Promise.all(folders.splice(0).map(folder => rm(folder, { recursive: true, force: true }))); vi.unstubAllEnvs(); });

describe("spawnfile train --scene", () => {
  it("delegates the scene file and its run options", async () => {
    const runTrainingScene = vi.fn(async () => 0);
    const code = await runCli(["train", "cafe.yaml", "--scene", "--out", "out", "--model-endpoint", "https://proxy/v1", "--days", "2", "--seed", "9", "--max-tokens", "500"], {
      handlers: { runTrainingScene }, streams: { stdout() {}, stderr() {} } });
    expect(code).toBe(0);
    expect(runTrainingScene).toHaveBeenCalledWith(expect.objectContaining({ file: "cafe.yaml", out: "out", days: 2, seed: 9, maxTokens: 500, runtime: "daimon", command: "daimon-runtime", endpoint: "https://proxy/v1", keyEnv: "SCENE_MODEL_KEY" }));
  });

  it("requires an output, an endpoint and whole numbers", async () => {
    const stderr: string[] = [];
    const streams = { stdout() {}, stderr: (value: string) => stderr.push(value) };
    expect(await runCli(["train", "cafe.yaml", "--scene"], { handlers: { runTrainingScene: vi.fn(async () => 0) }, streams })).not.toBe(0);
    expect(await runCli(["train", "cafe.yaml", "--scene", "--out", "o", "--model-endpoint", "u", "--days", "1.5"], { handlers: { runTrainingScene: vi.fn(async () => 0) }, streams })).not.toBe(0);
    expect(stderr.join("\n")).toContain("--scene requires --out and --model-endpoint");
    expect(stderr.join("\n")).toContain("must be non-negative integers");
  });

  it("refuses to start without the endpoint key", async () => {
    vi.stubEnv("SCENE_TEST_KEY", "");
    await expect(runTrainingScene({ file: "x", out: "o", days: 1, seed: 1, maxTokens: 1, runtime: "daimon", command: "x", endpoint: "u", keyEnv: "SCENE_TEST_KEY", streams: { stdout() {}, stderr() {} } }))
      .rejects.toThrow("--scene needs the endpoint key in SCENE_TEST_KEY");
  });

  it("runs a scene through native host processes into --out", async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "spawnfile-scene-"));
    folders.push(folder);
    await writeFile(path.join(folder, "scene.yaml"), SCENE);
    await writeFile(path.join(folder, "host.cjs"), HOST);
    vi.stubEnv("SCENE_TEST_KEY", "present");
    const stdout: string[] = [];
    const code = await runTrainingScene({ file: path.join(folder, "scene.yaml"), out: path.join(folder, "out"), days: 1, seed: 1, maxTokens: 1000,
      runtime: "daimon", command: `${process.execPath} ${path.join(folder, "host.cjs")}`, endpoint: "https://proxy/v1", keyEnv: "SCENE_TEST_KEY", streams: { stdout: value => stdout.push(value), stderr() {} } });
    expect(code).toBe(0);
    expect(JSON.parse(stdout.at(-1)!)).toMatchObject({ scene: "tiny", status: "completed" });
    expect(JSON.parse(await readFile(path.join(folder, "out", "agents", "a", "native-agent.json"), "utf8"))).toMatchObject({ model: { name: "claude-sonnet-5-5" } });
  });
});
