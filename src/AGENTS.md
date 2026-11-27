# Src Guide

This folder contains all runtime code for the Spawnfile CLI and compiler.

## Structure

```text
src/
├── auth/         # Local auth profile storage and auth import flows
├── browser/      # `spawnfile/browser`: browser-safe organization resolution, scripted decisions, in-memory rooms
├── cli/          # User-facing command parsing and terminal entrypoints
├── compiler/     # Graph resolution, compile planning, and artifact emission
├── evidenceExportHelper/ # Package-owned local evidence helper recipe and authority
├── filesystem/   # File IO and path utilities
├── manifest/     # Spawnfile schema parsing and validation
├── projectAdapters/ # Runtime adapter modules declared in the root Spawnfile
├── recording/    # Deployed wake evidence, moment composition and immutable local sync
├── release/      # Drained release: identity no-op, drain/resume, ledger, image pruning, failure notifier
├── report/       # Diagnostics and compile report generation
├── runtime/      # Runtime adapter contract and bundled adapters
├── target/       # Project-neutral target-resource public contracts
├── volume/       # Host-fed volumes: atomic-swap refresh, integrity verify, single-writer lock
└── shared/       # Small cross-cutting constants, types, and errors
```

Each subfolder is a boundary. Keep logic inside the narrowest folder that can own it.

## Rules

- Keep modules focused and test them in place.
- Prefer pure functions over stateful classes unless a stateful abstraction is clearly simpler.
- Shared types should live in the smallest sensible scope and be re-exported through barrels.
- Avoid cross-folder reach-through imports when a local barrel can express the boundary.
