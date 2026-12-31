# Browser Guide

This folder owns `spawnfile/browser`: a browser-safe, model-free view of an exported Spawnfile organization. It resolves a map of exported text files into teams, agents, room grants, memory bank access and tool grants, then runs authored decisions against an in-memory room transport.

## Structure

```text
src/browser/
├── index.ts                     # Public barrel for `spawnfile/browser`
├── types.ts                     # Public result, inspection and contract types
├── limits.ts                    # Supported limits, file names and the Simfile identifier form
├── paths.ts                     # Virtual path normalization and in-tree ref resolution
├── resolveOrganization.ts       # Manifest graph walk, canonical agent identities, representatives
├── rooms.ts                     # Declared Moltnet rooms into members, bindings, readers and writers
├── memory.ts                    # Declared memory banks into concrete agent access; safe metadata only
├── grants.ts                    # Effective runtime, execution and MCP tool grants with credential masking
├── policy.ts                    # `browser-agents.json`: scripted, weighted, or mind decisions
├── random.ts                    # Seeded, per-decision deterministic draws
├── transport.ts                 # Isolated in-memory room transport with write guards and dedup
├── createBrowserOrganization.ts # Public factory that wires the pieces together
├── pilot.test-helper.ts         # Tiny Noopolis-shaped export used by the tests
├── bundle.test.ts               # esbuild browser-platform bundle gate
└── *.test.ts                    # Colocated tests for each module
```

## Rules

- Nothing here may import a Node built-in, directly or through a barrel. Import native modules by file (`../manifest/schemas.js`, `../manifest/parseManifest.js`, `../shared/errors.js`), never `../manifest/index.js` or `../shared/index.js`. `bundle.test.ts` enforces this.
- Reuse native validation instead of restating it: manifests go through `parseManifest`, MCP inheritance through `resolveInheritedMcpServers`.
- No network, no MCP transport, no model or hosted call. A `mind` decision returns a wake; the host answers it with `resolve`. The transport is a closure over arrays.
- Everything is deterministic for a given file map and seed. Sort with `compareText`, never with locale comparison, and never read the clock or `Math.random`.
- World acts are returned as Simfile `world.act` contracts. This folder never applies them and never parses a Simfile.
- Inspection output must not carry credentials. Expose grants (names, transports, tool allowlists), not commands, URLs, env values or auth blocks.
- `memory.ts` keeps the compiler's access rules (`src/compiler/memoryResolution.ts`): a child-team slot reaches only its representatives. It exposes who may use a bank, never its store, and `canAccessMemory` denies anything it cannot name exactly.
- Inputs past a limit in `limits.ts` are refused with an error. Never truncate.
- Keep the published guide `website/src/content/docs/guides/browser.md` in step with the public API and limits.
