# Native Trial Lifecycle

Owns preparation, trusted observation intake, live checkpoint scheduling, bounded native wakes and durable trial outcomes. Use public case/candidate/storage/adapter contracts. Never decide agent strategy or production deployment. Source files and future stimuli remain outside the workspace until explicitly staged. A final mechanical witness and cancellation completeness are separate evidence.

`../stored.ts` runs a stored trial; it sits above `replay/`, which it publishes
through. Stored-trial preparation receives an isolated copy of this trial's record,
candidate, phase and resource mappings. It is trusted evaluator-side context:
never copy criteria, reference answers or future stimuli into the subject's
workspace. Preparing native tools/configuration must preserve declared candidate
bytes and record any deliberate environment reconstruction.

Public exports live in index.ts. Keep adjacent tests and required guides when extracting cohesive modules. Run targeted tests and retain90% per-file coverage on all four metrics; use real native/DSPy acceptance evidence separately from deterministic facade tests.

Scratch release requires confirmed native closure (no subject process alive) and
an allocated subject path. The closure gate must exclude concurrent subject writers.
Before removal, a bounded walk adds owner write/search only to owned directories;
each mode change uses an O_NOFOLLOW/O_DIRECTORY handle whose fstat ownership and
dev/ino match the checked directory. Never chmod by path or change file permissions.
Node's public directory enumeration remains path-based; ancestor swaps still need
a writer the closure gate excludes. Do not claim race-freedom against other writers.
Foreign-owned/replaced directories and traversal-limit breaches are reported rather
than widened or silently skipped.

Judge response audits use the existing protected trial event sink. They are not
native observations and never enter subject snapshots. Persistence failure must
prevent a durable success report and cannot trigger citation repair.

Subject efficiency consumes only returned per-turn native usage totals, never usage
observations or judge/optimizer accounting. Attest completeness only after all
expected native work closes successfully, host work settles and usage coverage is
complete. Per-turn checks receive that turn's own totals; an open handle is still
incomplete. Preserve nulls and reject invalid counters/overflow before arithmetic.

An adapter may publish a redacted `SubjectStartupDiagnostic` on a subject that
never became ready. The runner accepts it structurally — it never imports an
adapter — refuses any other shape, persists it through its own durable sink and
carries it on the report, so a failure explains itself without a second run.

The same failure may hand over an unredacted capture. The runner writes it once
into the trial's own directory as an operator-only `0600` file, refusing any name
that is not a plain file name, and keeps only its path in the record. That
directory is the operator's own run output beside the trial scratch, never inside
the content store, so no replay, viewer projection or report can reach it: the
boundary this repository enforces is the audience of a shipped artifact, not the
existence of bytes on the operator's disk.

A subject can close its own execution and still leave the delivery accepted and
deferred awaiting external input. That is the agent failing the task, not the
machine failing the trial, so the report's `execution` is `deferred` rather than
`failed` and the trial is scored. It is claimable only with the adapter's own
blocked receipt plus the proofs behind a confirmed stop — matching closed native
work, idle runtime, acknowledged stop and observed exit — and an uncertain, hung,
crashed, aborted or deadline-killed execution stays `failed` exactly as before.

When that demotion happens, the report says which fault caused it, and there are
two of them. The deferral is the subject's outcome and the demotion is the
machine's, and while they shared one `error` an unprovable closure published the
subject's own "delivery blocked awaiting external input" as the reason a trial was
unscorable — the sentence that sent two investigations after the agent instead of
after the missing proof. `error` now leads with `Native closure unproven (<cause>)`
from the receipt's closed `StopUnconfirmed` vocabulary when containment is in
doubt, or with `Native trial unscorable for want of terminal evidence (<cause>)`
from `unevidenced` when the runtime is provably quiet and this trial simply has no
frame to be scored from — followed by `on wake <id>`, because a trial that ran
several wakes has to say which delivery that refusal was read from — and keeps what
the turn said after either. The two are never collapsed: one says a worker may
still be spending and the other says it is not, and they call for fixes in
different places. Naming a cause grants nothing: the verdict and every proof
behind it are unchanged.

Deferred is never success. The unanswered delivery is itself a final failing
witness, so a deferred trial can never report `pass`; the measured checks keep
their own verdicts and weights, so a missing artifact stays a missing artifact in
the score's denominator rather than becoming a measured zero. An errored terminal
plan still outranks the deferral: an evaluation that could not measure remains
unscorable instead of being published as a behavioural zero.

A subject can also run out of a budget it declared itself (tokens, requests or
timeout). An adapter labels that turn `limit` only from the runtime's sealed
declared-limit stop on the closed execution, and the report's `execution` is
`limit-exceeded` with the same `limit`. It follows the deferral's proofs and
demotion exactly — an unproven closure, missing terminal evidence or cancellation
makes it `failed` — and it is never a pass: a final failing witness names the
limit. Unlike a deferral, the closed execution settles `subjectUsage`, so an
artifact it never wrote is an observed absence and fails its checks.

Evaluation services preserve injected grader runtimes alongside judges and embeddings.

Preparation receives the caller's leased `slot` descriptor unchanged; SubjectStart
receives the same identity. Runtime integrations own resource mapping. Never infer
fixed worker identities, ports or paths in the experiment layer.

Persist host durationMs through final evaluation/closure and subject adapter ID,
requested model and declared isolation. These are host/declared receipts, not
model-identity or historical-fidelity attestations. Old captures retain unknowns.

Stored native reports retain a cloned evaluated candidate manifest and optional
optimizer round before durable evaluation publication. Preserve rejected proposals
and round attribution through replay; sealed tests have no search round.

When retainDeferredStatus is selected, record preDeferralStatus from the combined
terminal/live/turn gates before appending the delivery witness. Training owns
reward policy; never turn a deferred delivery into pass. Default report bytes
retain their existing shape when the flag is absent.

Classify failed execution at the failure decision. Only subjects with no tool/action
observations, output, non-empty collected artifacts, native usage, completed/deferred
turn or decisive witness may be native-infrastructure. Retain behavior across failed
collections and later empty results. A failed collection prevents establishing
absence unless every failed turn carries explicit all-zero neutral admission
counters, with no retained behavior. Persist collectionFailed so replay/retry must
re-derive that exception; missing or partial counters cannot authorize replacement.
Unfinished collections always block; other collection/closure/evaluation failures
are measurement failures, and decisive witnesses are behavioral failures. A turn whose
adapter reports `failure: 'quota'` (the engine refused on subscription quota) is a
`quota` failure: never replaced, and scoring stops the run naming the quota. Operator
and trial-deadline cancellation outrank finalization failures: execution stays
interrupted without failureKind and is never replaceable.

Retain the native execution error when collection fails before status handling.
Observation closure, final collection and final evaluation errors append their
stage to the earlier failure; none may replace the original cause.

PreparedTrial.collect(outcome?) receives cloned returned turns, including adapter evidence. Live snapshots before the first return omit outcome; later live snapshots contain only returned turns.

`subjectUsage.settled` attests the subject execution closed completed, host-settled and
stop-proven, independent of token accounting; only it certifies an observed artifact absence.
`status` still requires complete usage, so a retried trial can be settled with partial usage:
absent required artifacts fail while token-efficiency stays unknown.

Every trial has an evidence directory, `<trial root>/evidence`, handed to the
adapter as `SubjectStart.evidencePath`: an adapter that owns a runtime saves that
runtime's full logs there before tearing it down, on every path. A turn result's
`failureText` (the runtime's whole account of a turn that did not complete) is
written there once as `turn-<id>.failure.txt` (`0600`) and removed from the
result before anything is persisted; the durable record keeps the one-line
`error`. Like the operator capture it is the operator's own disk, never the
content store, so no replay, report or viewer reaches it.

A stop is given `capabilities.stopAcknowledgementMs` to acknowledge (default 2
seconds): an adapter whose stop saves its runtime's logs before removing it
declares what that needs, and a stop still open past the bound is unconfirmed.
