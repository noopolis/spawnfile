import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Runs dependency-cruiser over src/ and gates import cycles edge by edge.
 *
 * dependency-cruiser's own known-violations file matches a cycle by its exact
 * member list, so removing one edge can surface a "new" cycle for an edge that
 * was already known. This gate records the edges that sit inside a strongly
 * connected component instead. It fails when a module joins a cycle, when the
 * number of cycle edges grows, or when the baseline is out of date. An edge
 * between two modules that were already cyclic, such as a barrel import
 * repointed to its leaf, is accepted as moved while the total shrinks.
 * `--update` rewrites the baseline only when nothing was added.
 */

export type CruiseDependency = {
  circular?: boolean;
  dependencyTypes: string[];
  resolved: string;
  rules?: { name: string; severity: string }[];
  valid: boolean;
};

export type CruiseModule = {
  coreModule?: boolean;
  couldNotResolve?: boolean;
  dependencies: CruiseDependency[];
  rules?: { name: string; severity: string }[];
  source: string;
  valid: boolean;
};

export type CycleReport = {
  clusters: string[][];
  edges: string[];
  modules: number;
};

const CYCLE_RULE = "no-circular";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE = path.join(ROOT, ".dependency-cruiser-known-cycles.txt");

/** Finds every edge between src modules that lies inside a strongly connected component. */
export const findCycles = (modules: CruiseModule[]): CycleReport => {
  const sources = modules.filter((m) => m.source.startsWith("src/") && !m.coreModule && !m.couldNotResolve);
  const names = new Set(sources.map((m) => m.source));
  const graph = new Map(sources.map((m) => [
    m.source,
    [...new Set(m.dependencies.map((d) => d.resolved).filter((r) => names.has(r)))].sort(),
  ]));
  const order = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const clusters: string[][] = [];
  for (const start of [...graph.keys()].sort()) {
    if (order.has(start)) continue;
    const visit = (node: string): void => {
      order.set(node, order.size);
      low.set(node, order.get(node)!);
      stack.push(node);
      onStack.add(node);
      const work: [string, number][] = [[node, 0]];
      while (work.length > 0) {
        const frame = work[work.length - 1]!;
        const [current, next] = frame;
        const targets = graph.get(current)!;
        if (next < targets.length) {
          frame[1] += 1;
          const target = targets[next]!;
          if (!order.has(target)) {
            order.set(target, order.size);
            low.set(target, order.get(target)!);
            stack.push(target);
            onStack.add(target);
            work.push([target, 0]);
          } else if (onStack.has(target)) {
            low.set(current, Math.min(low.get(current)!, order.get(target)!));
          }
          continue;
        }
        work.pop();
        const parent = work[work.length - 1];
        if (parent) low.set(parent[0], Math.min(low.get(parent[0])!, low.get(current)!));
        if (low.get(current) !== order.get(current)) continue;
        const members: string[] = [];
        let member: string;
        do {
          member = stack.pop()!;
          onStack.delete(member);
          members.push(member);
        } while (member !== current);
        if (members.length > 1 || targets.includes(current)) clusters.push(members.sort());
      }
    };
    visit(start);
  }
  const clusterOf = new Map<string, number>();
  clusters.forEach((members, index) => members.forEach((m) => clusterOf.set(m, index)));
  const edges: string[] = [];
  for (const [from, targets] of graph) {
    for (const to of targets) {
      if (clusterOf.has(from) && clusterOf.get(from) === clusterOf.get(to)) edges.push(`${from} -> ${to}`);
    }
  }
  clusters.sort((a, b) => b.length - a.length || a[0]!.localeCompare(b[0]!));
  return { clusters, edges: edges.sort(), modules: clusterOf.size };
};

/** Lists rule violations other than cycles, which this gate checks against the baseline. */
export const findRuleViolations = (modules: CruiseModule[]): string[] => {
  const violations: string[] = [];
  for (const m of modules) {
    for (const rule of m.rules ?? []) {
      if (rule.severity === "error") violations.push(`${rule.name}: ${m.source}`);
    }
    for (const d of m.dependencies) {
      for (const rule of d.rules ?? []) {
        if (rule.name !== CYCLE_RULE && rule.severity === "error") violations.push(`${rule.name}: ${m.source} -> ${d.resolved}`);
      }
    }
  }
  return [...new Set(violations)].sort();
};

export type BaselineComparison = {
  /** Edges that pull a module into a cycle it was not part of. */
  added: string[];
  /** Edges new to the baseline whose ends were both already cyclic. */
  moved: string[];
  stale: string[];
};

const endpoints = (edge: string): string[] => edge.split(" -> ");

/** Compares current cycle edges with the recorded baseline. */
export const compareBaseline = (current: string[], known: string[]): BaselineComparison => {
  const now = new Set(current);
  const before = new Set(known);
  const knownModules = new Set(known.flatMap(endpoints));
  const fresh = current.filter((edge) => !before.has(edge));
  return {
    added: fresh.filter((edge) => endpoints(edge).some((module) => !knownModules.has(module))),
    moved: fresh.filter((edge) => endpoints(edge).every((module) => knownModules.has(module))),
    stale: known.filter((edge) => !now.has(edge)),
  };
};

export const parseBaseline = (text: string): string[] => (
  text.split("\n").map((line) => line.trim()).filter((line) => line.length > 0 && !line.startsWith("#"))
);

export const formatBaseline = (edges: string[]): string => (
  "# Import edges inside a cycle that predate the dependency gate. Shrink, never grow.\n"
  + "# Regenerate after removing cycles with: npm run check:deps -- --update\n"
  + edges.map((edge) => `${edge}\n`).join("")
);

const cruise = (): CruiseModule[] => {
  const output = execFileSync(
    path.join(ROOT, "node_modules", ".bin", "depcruise"),
    ["src", "--config", ".dependency-cruiser.cjs", "--output-type", "json"],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );
  return (JSON.parse(output) as { modules: CruiseModule[] }).modules;
};

const main = (): number => {
  const update = process.argv.includes("--update");
  let modules: CruiseModule[];
  try {
    modules = cruise();
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout;
    if (!stdout) throw error;
    modules = (JSON.parse(stdout) as { modules: CruiseModule[] }).modules;
  }
  const report = findCycles(modules);
  const known = parseBaseline(readFileSync(BASELINE, "utf8"));
  const { added, moved, stale } = compareBaseline(report.edges, known);
  const grew = report.edges.length > known.length;
  const ruleViolations = findRuleViolations(modules);
  console.log(`cycles: ${report.modules} modules in ${report.clusters.length} clusters, ${report.edges.length} edges (baseline ${known.length})`);
  if (update && added.length === 0 && !grew && (stale.length > 0 || moved.length > 0)) {
    writeFileSync(BASELINE, formatBaseline(report.edges));
    console.log(`baseline: removed ${stale.length} stale edges, recorded ${moved.length} moved edges`);
    return ruleViolations.length > 0 ? 1 : 0;
  }
  for (const violation of ruleViolations) console.error(violation);
  for (const edge of added) console.error(`new cycle edge: ${edge}`);
  if (grew) console.error(`cycle edges grew from ${known.length} to ${report.edges.length}`);
  const outdated = stale.length + moved.length;
  if (outdated > 0) console.error(`${outdated} baseline edges are out of date; run npm run check:deps -- --update`);
  return ruleViolations.length > 0 || added.length > 0 || grew || outdated > 0 ? 1 : 0;
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
