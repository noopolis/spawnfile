# Changelog

Changes to Spawnfile's public package surface. Version bumps record their notes here.

## Unreleased

### Adapter training hooks receive Spawnfile services

- Training hook options now carry `host`, a `RuntimeTrainingHost` exported from `spawnfile/adapter`.
  - This covers `RuntimeTrainingRunOptions`, `RuntimeTrainingJudgeOptions` and `RuntimeTrainingLoginOptions`.
  - The host compiles, builds and runs trial projects, builds login images, runs the training CLI and runs native trials.
- Adapter training code no longer imports the compiler, which removes the last import cycle in `src/`.
- `nativeTrainingCapability` and `nativeLoginCapability` keep their signatures.
- A custom hook receives `host` as an extra field and may ignore it.
- Spawnfile is the only caller of these hooks, so the change needs no compatibility shim.
- See [the adapter guide](specs/RUNTIME_ADAPTERS.md#spawnfile-services-in-training-hooks).

### Dependency gate

- `npm run check:deps` now fails on any import cycle in `src/`, type-only and dynamic imports included.
- The known-cycles baseline is gone: there are no cycles left to record.
