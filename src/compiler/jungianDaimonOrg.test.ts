import { globSync } from "node:fs";
import { chmod, mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  readUtf8File,
  removeDirectory,
  writeUtf8File
} from "../filesystem/index.js";

import { buildCompilePlan } from "./buildCompilePlan.js";
import { compileProject } from "./compileProject.js";

vi.mock("./moltnetBinaries.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./moltnetBinaries.js")>();
  const { stageTrustedTestMoltnetRelease } = await import(
    "../../fixtures/support/trustedMoltnetRelease.js"
  );
  return {
    ...actual,
    stageMoltnetBinaries: async (outputDirectory: string, options: Parameters<
      typeof actual.stageMoltnetBinaries
    >[1]) => ({
      ...await stageTrustedTestMoltnetRelease(outputDirectory, options),
      capabilities: ["daimon-bridge", "pi-bridge"] as const
    })
  };
});

const temporaryDirectories: string[] = [];
const exampleRoot = path.resolve(process.cwd(), "examples", "jungian-daimon-org");

const createFakeMoltnetCli = async (): Promise<string> => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "spawnfile-jungian-moltnet-cli-"));
  temporaryDirectories.push(directory);
  const cliPath = path.join(directory, "moltnet.cjs");
  await writeUtf8File(
    cliPath,
    [
      "#!/usr/bin/env node",
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "const args = process.argv.slice(2);",
      "if (args[0] === 'version') { process.stdout.write('0.0.0-test\\n'); process.exit(0); }",
      "if (args[0] === 'skill' && args[1] === 'install') {",
      "  const flags = new Map();",
      "  for (let index = 2; index < args.length; index += 2) flags.set(args[index], args[index + 1]);",
      "  const runtime = flags.get('--runtime');",
      "  const workspace = flags.get('--workspace');",
      "  const targets = runtime === 'codex'",
      "    ? [path.join(workspace, '.agents', 'skills', 'moltnet', 'SKILL.md'), path.join(workspace, '.codex', 'skills', 'moltnet', 'SKILL.md')]",
      "    : [path.join(workspace, 'skills', 'moltnet', 'SKILL.md')];",
      "  for (const target of targets) { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, '# Moltnet\\n'); }",
      "  process.stdout.write(`${targets.join(', ')}\\n`);",
      "  process.exit(0);",
      "}",
      "process.stderr.write(`unexpected args: ${args.join(' ')}\\n`);",
      "process.exit(1);"
    ].join("\n") + "\n"
  );
  await chmod(cliPath, 0o755);
  return cliPath;
};

const councilOf = (self: string): string[] =>
  ["animus", "representative", "shadow"].map((part) => `${self}-${part}`);

describe("jungian daimon org example", () => {
  afterEach(async () => {
    await Promise.all(temporaryDirectories.splice(0).map((directory) => removeDirectory(directory)));
  });

  it("keeps each council bank inside its own self", async () => {
    const plan = await buildCompilePlan(exampleRoot);
    const slots = (bankId: string) => (plan.memoryAccess ?? [])
      .filter((entry) => entry.bank.id === bankId)
      .map((entry) => entry.slotId)
      .sort();
    expect(slots("luna-council")).toEqual(councilOf("luna"));
    expect(slots("selene-council")).toEqual(councilOf("selene"));
  });

  it("compiles private councils that accept only their members' credentials", async () => {
    const previousCli = process.env.SPAWNFILE_MOLTNET_CLI;
    process.env.SPAWNFILE_MOLTNET_CLI = await createFakeMoltnetCli();

    try {
      const outputDirectory = await mkdtemp(path.join(os.tmpdir(), "spawnfile-jungian-out-"));
      temporaryDirectories.push(outputDirectory);
      await compileProject(exampleRoot, { outputDirectory });

      const configs = await Promise.all(
        globSync("container/rootfs/var/lib/spawnfile/moltnet/servers/*/Moltnet.json", { cwd: outputDirectory })
          .map(async (file) => JSON.parse(await readUtf8File(path.join(outputDirectory, file))))
      );
      for (const self of ["luna", "selene"]) {
        const config = configs.find((entry) => entry.network.id === `${self}_inner`);
        expect(config.auth).toMatchObject({
          agent_registration: "disabled", mode: "bearer", public_read: false
        });
        expect(config.server.human_ingress).toBe(false);
        // Every credential is bound to exactly one council member.
        expect(config.auth.tokens.map((token: { agents?: string[] }) => token.agents).sort())
          .toEqual(councilOf(self).map((member) => [member]));
        expect(config.rooms).toHaveLength(1);
        expect(config.rooms[0]).toMatchObject({
          id: `${self}-council`, visibility: "private", write_policy: "members"
        });
        expect([...config.rooms[0].members].sort()).toEqual(councilOf(self));
      }
    } finally {
      if (previousCli === undefined) delete process.env.SPAWNFILE_MOLTNET_CLI;
      else process.env.SPAWNFILE_MOLTNET_CLI = previousCli;
    }
  }, 40_000);
});
