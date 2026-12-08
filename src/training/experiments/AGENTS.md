# Experiment Lifecycle

Owns isolated trial lifecycle, budgets, cancellation and phase access.

- Compose public case, candidate, subject, evaluation and storage interfaces.
  Do not implement the agent's cognitive loop or production organization strategy.
- Reset frozen workspace, evidence, tool and memory fixtures for each attempt.
  Keep authoritative records and labels outside subject-writable state.
- Enforce explicit train/validation/sealed-test access; preserve repetition IDs.
- Account for subject, optimizer, judge and embedding work separately. Terminal
  usage cannot be advertised as an exact live spending ceiling.
- A launched process or exit zero is insufficient: require observable completion
  and artifacts. Cancellation must reach owned work and report incomplete evidence.
- Follow the [initial live policy](../../docs/live-evaluation.md): consume persisted
  observations, stop only on selected final mechanical failures, and distinguish
  cancel request, acknowledgement and quiescence. Semantic checkpoints cannot gate
  continued work. Preserve late effects/usage and separate infrastructure outcomes.
- Test failed preparation, partial capture, timeout, cancellation and cleanup as
  well as successful isolated trials. Never use mutable production fixtures.

Layering is trials, then replay, then training, with costs and repair beside
training. Folders import each other through their `index.ts`. What several
folders share sits at this root, below every folder that uses it: `criteria.ts`
(frozen criteria), `partition.ts` (train/validation partitions), `digest.ts`
(training digest), `recovery.ts` (`TrainingOptions` and stored-report recovery)
and `stored.ts` (a stored trial, which publishes through `replay/`). Root files
import folder indexes; folders import root files directly. `training/index.ts`
re-exports the root leaves that never import `training/`. `npm run check:deps`
rejects any import cycle.
