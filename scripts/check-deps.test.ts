import assert from "node:assert/strict";
import test from "node:test";

import { compareBaseline, findCycles, findRuleViolations, formatBaseline, parseBaseline } from "./check-deps.ts";
import type { CruiseModule } from "./check-deps.ts";

const mod = (source: string, deps: string[], extra: Partial<CruiseModule> = {}): CruiseModule => ({
  dependencies: deps.map((resolved) => ({ dependencyTypes: ["local"], resolved, valid: true })),
  source,
  valid: true,
  ...extra,
});

test("findCycles reports only edges inside strongly connected components", () => {
  const report = findCycles([
    mod("src/a.ts", ["src/b.ts", "src/leaf.ts", "node:fs"]),
    mod("src/b.ts", ["src/c.ts"]),
    mod("src/c.ts", ["src/a.ts", "src/leaf.ts"]),
    mod("src/leaf.ts", []),
    mod("src/self.ts", ["src/self.ts"]),
    mod("node:fs", [], { coreModule: true }),
  ]);
  assert.deepEqual(report.edges, [
    "src/a.ts -> src/b.ts",
    "src/b.ts -> src/c.ts",
    "src/c.ts -> src/a.ts",
    "src/self.ts -> src/self.ts",
  ]);
  assert.deepEqual(report.clusters, [["src/a.ts", "src/b.ts", "src/c.ts"], ["src/self.ts"]]);
  assert.equal(report.modules, 4);
});

test("compareBaseline flags new and stale edges", () => {
  assert.deepEqual(compareBaseline(["x", "y"], ["y", "z"]), { added: ["x"], stale: ["z"] });
});

test("baseline text round-trips without comments", () => {
  assert.deepEqual(parseBaseline(formatBaseline(["src/a.ts -> src/b.ts"])), ["src/a.ts -> src/b.ts"]);
});

test("findRuleViolations ignores the baselined cycle rule", () => {
  const cyclic = mod("src/a.ts", ["src/b.ts"]);
  cyclic.dependencies[0]!.rules = [{ name: "no-circular", severity: "error" }, { name: "no-upward", severity: "error" }];
  assert.deepEqual(findRuleViolations([cyclic, mod("src/orphan.ts", [], { rules: [{ name: "no-orphans", severity: "error" }] })]), [
    "no-orphans: src/orphan.ts",
    "no-upward: src/a.ts -> src/b.ts",
  ]);
});
