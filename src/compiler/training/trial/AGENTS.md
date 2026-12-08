# Shared production trial services

- `project.ts` projects the subject's real project into a one-agent manifest
  with team inheritance and source-relative paths intact. Trial projects drop
  other members, networks, external participants, schedules and nested training.
- `docker.ts` runs bounded Docker commands and readiness polling.
- `volumes.ts` assigns trial-owned volume names and fills declared starting
  state using the account of the compiled harness.
- `evidence.ts` streams container logs and diagnostic archives onto the
  operator's disk with byte-preserving secret masking. Bounds, refused paths,
  and capture failures go into the evidence manifest.
- `realmLock.ts` uses a SQLite lock per training profile, keeps a durable
  cleanup note, and recovers resources left by a dead holder.
- `realmTurns.ts` grants exclusive turns to containers using the same login
  realm. `judgePool.ts` queues requests for warm judge containers.
- `types.ts` describes the trial handles and wake results used by pooling and
  caching. `cache/` stores and replays measured trials and judgments.

Native trial boot, wake, gateway, judging and login are owned by the selected
runtime. The Daimon implementation lives in `src/runtime/daimon/training/trial/`.

`index.ts` also re-exports the moment schema and wake rendering, the deployment
lineage helper and `slugify`. Runtime trials import them here because
`src/compiler/index.ts` and `src/compiler/training/index.ts` load every runtime
adapter. Compile, build and run come from the hook's `options.host`.
