/**
 * Architecture gates for Spawnfile. Run with `npm run check:deps`.
 *
 * - No circular imports, type-only imports included: the source is a strict
 *   downward graph. Cycles that predate this gate are recorded in
 *   .dependency-cruiser-known-violations.json and ignored with --ignore-known;
 *   any new cycle fails. Shrink that file, never grow it.
 *
 * Tests may reach internals and are left out of the graph.
 */
/** @type {import("dependency-cruiser").IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "Circular imports make load order fragile and hide the layering of the compiler.",
      from: {},
      to: { circular: true }
    }
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: ["\\.test\\.ts$", "^(dist|coverage|\\.tmp|\\.runtime|\\.spawn)/"] },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
    combinedDependencies: false,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
      extensions: [".ts", ".js", ".mjs", ".cjs", ".json", ".d.ts"]
    }
  }
};
