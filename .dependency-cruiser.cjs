/**
 * Architecture gate for Spawnfile. Run with `npm run check:deps`.
 *
 * No circular imports, type-only and dynamic imports included: the source is
 * a strict downward graph, and any cycle fails the gate.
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
