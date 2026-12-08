# Daimon Runtime Adapter

This folder lowers a resolved Spawnfile organization into the public
`noopolis.daimon.organization-runtime.v1` contract. It owns no model CLI
argv, credential copying, MCP process, scheduler, or Moltnet
bridge code. Daimon owns one wake at a time after this adapter has prepared
the organization artifact.

Keep the generated configuration strict and source-free. The adapter emits
one organization host target (at most 32 agents), not one generated engine
application per agent. It permits only compiler-owned Moltnet public-wake
attachments; Daimon consumes a generic 0700 private ingress itself. `runtime:
pi` remains the legacy generated Pi path.

The `image/` directory owns the generic image context, local builder, and pinned publisher.
`package-assets.json` lists the contract files copied into the installed CLI.

`recordingIo.ts` owns live Node byte transport and wake ledger decoding.
`recordingSnapshot.ts` owns the released snapshot history layout and manifest decoder.
Rewind supplies the contained history reader and verifies copied trees.

`install.ts` owns the registry install hints and builds the native container recipe.
`daimonInstall.ts` verifies the selected architecture's image receipt, manifest,
and executables. `localDaimonAuthority.ts` validates the explicit non-production
loopback image identity shared with schedule authority.

The consumed Daimon manifest declares stable Codex, AGY and Grok host-realm volumes
plus their opaque bootstrap slots. This adapter renders those resources but
never starts a provider CLI, D-Bus, or a turn.

All host-realm volumes and the per-turn usage ledger carry
`lifecycle: "exclusive-reattach"`. That is not decoration: without it the
volume name folds in the run id (`createPersistentVolumeName`), so a fresh
`spawnfile up` gets an empty volume. For the AGY realm that means an empty OS
keyring and a repeat of the interactive browser OAuth, which has no headless
equivalent; for the ledger it means cross-deployment accounting is impossible.
The usage ledger is provisioned unconditionally, for every Daimon
organization — Codex writes its advisory per-turn usage here too, not just
AGY and Grok, and Daimon's wake fuse now refuses to arm at all if this
directory is missing or unreadable (`ensureUsageLedgerReadable` in Daimon's
`wakeFuse.ts`). Its mount id stays `daimon-grok-usage-ledger` because the id
is the volume identity and renaming it orphans existing data. The container
entrypoint also fixes this directory group-writable (`0770`, not `0750`):
Codex and AGY write from the organization-uid runtime process
(`renderDaimonUsageLedgerProvisioning` in `src/runtime/daimon/host/brokerRender.ts`),
not the Grok-only broker, so a mode granting the group only read+execute lets
that process list the directory but not create `usage.jsonl` inside it. The
file itself is handed to broker:organization at `0660` on every start: Daimon's
wake fuse creates it empty as the organization uid at `0640` when absent, which
locked the broker out and silently dropped every Grok usage row. That
fix-up is `chown root, chmod, chown to the final broker:organization owner`
— in that order, never `install -d`'s create-then-chown-then-chmod — because
root only ever chmods a path it currently owns: it has `CAP_CHOWN` but not
`CAP_FOWNER` (`runProject.ts`'s capability set), so chmod-ing *after* handing
ownership to the broker uid fails closed with `EPERM`. And it never creates
the directory itself: `/var/lib/spawnfile/daimon` (the shared parent every
Daimon-under-`/var/lib/spawnfile/daimon` mount lives under — AGY/Grok realms,
wake fuse, broker realm, this ledger) must stay a shared, root-owned,
universally traversable ancestor (`secureFixedTraversalAncestor`,
`containerDaimonOwnershipGuardRender.ts`), never chowned to the organization
uid by the generic per-mount ancestor walk that every other private directory
goes through — an organization with an AGY or Grok agent would otherwise
leave that shared parent owned by the organization uid as a side effect of
securing its own realm mount, which then blocks *every other* differently-owned
child (concretely, this ledger) from ever being created there at all.

`preflightAgent` runs, for `spawnfile validate`, exactly the per-agent checks
compile would refuse on: the MCP validations below, the Codex policy pairing,
and the public instruction-size limit (`assertDaimonInstructionBounds`, the
same function `createDaimonContainerTargets` applies). A stdio MCP command may
be rooted at `<instance-root>/` because a resolved `${workspace}` command lives
there until container rendering makes it absolute.

All three engines lower declared MCP servers and Moltnet surfaces. AGY was
excluded until Daimon learned to register its per-wake MCP endpoint through
`agy mcp add`; the compiler-side MCP validations (explicit tools allowlist,
absolute stdio command) are engine-independent and still apply.

`contract-manifest.json`/`.sha256` and `grokWorkerConfigBytes.ts` are vendored
from a Daimon checkout by `scripts/vendor-daimon-grok-contract.ts` and never
edited by hand. `grokWorkerContract.ts` serves Daimon's worker `config.toml`
bytes only when they hash to the manifest's per model x effort pin, and mirrors
Daimon's sandbox-profile renderer byte for byte (pinned by Daimon-rendered
samples). The manifest also pins Grok CLI 1.0.34 (URL + sha256 per
architecture), which the runtime image, the local builder, and generated
organization images all verify.

The consumed v7 manifest carries engine descriptors, a separate clocked config matrix, slot-routed control protocol v4
and projection v3. Spawnfile renders only the unclocked production matrix; the
clocked matrix stays vendored with the manifest. Re-vendoring changes the whole-manifest authority:
the old published pin must fail compilation until publication and re-pinning,
even for an unclocked organization. Never weaken the image or schedule/attention
receipt gates to bridge that release gap.

`wakeMoments.ts` mirrors the optional data-only wake recording capability;
`contractManifest.ts` requires it and `agents[].recording` together. Its presence
in the receipt-bound manifest, never a version guess, permits recording.
`recording.ts` lowers the shared training record-volume resolver to container
backing paths and emits per-agent private recording stores. Their mounts use
`exclusive-reattach` and the ordinary Daimon 0700 ownership preparation; snapshots
never use workspace links. Compilation enforces capability before emission.

The consumed manifest also pins the native Grok broker source/x64/arm64
digests, fixed root/org/broker/worker identities, root-only registrations,
and loopback-only provider/MCP endpoints. Container provisioning must match
that authority exactly and must not publish either broker port.

Every Grok agent is brokered, so `grokModel.ts` requires its model in full:
`execution.model.primary` with `provider: xai`, a name from the manifest's
closed list (`grok-4.6`, `grok-4.5`, `grok-build`), a target-level
`auth.method: grok`, and `reasoning_effort` (`low`, `medium`, `high`), with no
fallback and no model-level auth. The pair lowers to `engine.model` and
`engine.reasoningEffort` and selects the manifest-pinned worker `config.toml`.
Nothing is defaulted: Grok 1.0.34 silently drops an undeclared effort and its
catalog default for `grok-4.6` is `high`. `grok` auth is Daimon-owned — it
never becomes `SPAWNFILE_CLI_AUTH_JSON`, an api-key secret, or a host import.
AGY still refuses any `execution.model`; Codex refuses Grok auth.

`control.ts` is the one client for a running organization's control API
(port 19700): an ephemeral same-image curl helper in the container's network
namespace, with the bearer token and any JSON body on stdin, never argv: the
first line is the bearer header (curl reads it from a private temp file), the
rest is the body, streamed. A curl config line cannot carry the body: bookworm's
curl refuses lines of 100 KiB or more, which a judge's reflection wake exceeds. `spawnfile release` and production-booted training trials
both use it. `controlConstants.ts` holds the control port and the control token
env name, so `control.ts`, `drain.ts` and `wiring.ts` share one definition
without importing `config.ts`.

`gateway.ts` is the in-container auth gateway contract: env names, fixed
loopback port, config/key-table paths and versions, and the gatewayed-engine
seam. The descriptors carry no gateway field, so `isDaimonGatewayedEngine`
keys off the staging role: every realm-staged login (`portable-realm`,
`broker-realm`) is gatewayed, per-agent files and AGY's secret service never
are. Swap it for Daimon's own declaration once one is published. A gatewayed
engine's bootstrap leaf is bind-mounted under `DAIMON_GATEWAY_BOOTSTRAP_ROOT`
(root-only `0700`) instead of the descriptor's `bootstrapMountPath`, so neither
the organization nor the broker uid can read it. The Codex realm volume and its
mount path are unchanged; a brokered realm whose descriptor path is also its
broker's home mounts at a sibling `gateway-` path (`daimonGatewayRealmPath`),
same volume id. `auth import` is unchanged. One gateway key per organization,
shared by the runtime and the broker, is the accepted design. The gateway uid
is `DAIMON_GATEWAY_UID` in `runtimeIdentity.ts`.

Codex keeps isolated per-agent homes, but its credential authority is one durable
host realm. The runtime leases that realm across staging, readiness, the whole
turn and refreshed-credential promotion. Spawnfile mounts one opaque bootstrap
leaf per engine and an exclusive-reattach realm; never fan out bootstrap auth
into independently writable agent homes. Grok has its own broker authority;
AGY shares one native keyring authority.

Memory lowering is `memory.ts`'s `resolveDaimonAgentMemory` (split out of
`config.ts` to stay inside the 400-line source bound, and re-exported from
`config.ts` so existing importers are unaffected). Daimon accepts one
`memory` block per agent with `runtimeHomePath`, optional `source` and `tokenBudget`,
and optional `dreamSchedule` on a supporting v2 image. The adapter picks
a single declared bank deterministically
and emits it only when `resolveMnemeDurableMemoryMountPath` (`../mnemeMcp.ts`)
says the compiler mounts a durable volume for it. That predicate is shared with
`src/compiler/memoryArtifacts.ts` on purpose: a runtime home with no persistent
mount is absent or root-owned inside the container, so an in-process Mneme
runtime pointed at one fails its first write. Everything else -- postgres,
in-process `memory` stores, ephemeral persistence, or a second declared bank --
stays a `degraded` memory capability with no emitted block.

The selected bank's scheduled consolidation is independent of the agent's
ordinary work schedule. `schedules.ts` normalizes intervals and cron expressions.
`scheduleAuthority.ts` checks the selected image's manifest digest before the
compiler emits a dream schedule. Keep the known earlier image on awake memory.

That block carries no embedding configuration, and Daimon's CLI harness never
sets `memory.embeddingProvider`, so vector recall does not exist on this
runtime. A bank declaring `index.vector.enabled` still compiles and still
recalls -- lexically. `daimonMemoryVectorRecallWarning` says so as a compile
diagnostic and degrades the memory capability, because the alternative is a
declaration that is accepted verbatim and quietly means something else.
Forwarding the configuration instead would mean widening the digest-pinned
organization runtime contract and building an embedding provider in daimon.

`restrict_to_workspace` has the same shape of problem and the same answer.
`validateRuntimeOptions` allowlists it beside `engine`, and nothing under this
folder reads it: the organization runtime contract carries no
workspace-confinement field. PicoClaw lowers an identically named option for
real, which is what makes it look wired here.
`daimonWorkspaceRestrictionWarning` (in `adapter.ts`, next to the other compile
diagnostics) names the agent, states that the option reaches no runtime
behavior, and points at the picoclaw runtime as the way to actually get it.
Warn, never reject -- a project already declaring the option has to keep
compiling -- and never silently drop it, because a security option that is
accepted and ignored is worse than one that is refused. Implementing real
confinement is a daimon sandbox-profile change plus a contract widening, not an
adapter change.

## Credential ownership is a deploy-time contract

`runtimeIdentity.ts` is the single source of truth for the fixed container-side
uids a compiled Daimon image runs under (`DAIMON_ORGANIZATION_UID`,
`DAIMON_BROKER_UID`, `DAIMON_FIRST_WORKER_UID`);
`src/runtime/daimon/host/brokerRender.ts` re-exports them so the compiler and
the deploy path cannot drift apart. They are compiler-wide constants, not
per-organization values: the rendered entrypoint pins `uid=2000` and drops to it
with `setpriv --reuid`.

That number leaks into the *host* because Daimon validates a credential file's
owner against its own `process.getuid()` inside the container
(`portableCredentialMaterial.ts` for the Codex leaf, `agySubscriptionRealm.ts`
for the AGY unlock secret), Spawnfile bind-mounts those files read-only with no
ownership remapping, and both leaves are declared `opaqueMountTargets` so the
entrypoint ownership guard deliberately never chowns them. A host file therefore
keeps its host uid inside the container.

`runAuth.ts` consequently imposes two separate gates on the same file and both
must hold:

- `isUnsafeDaimonSourceFile` — the host gate. One bounded 0600 regular file with
  a single hard link, owned by the calling process, and never a root caller
  (`callerUid <= 0` is refused outright so a privileged process cannot launder
  credential material it does not own). Do not relax either clause.
- `assertDaimonCredentialContainerOwner` — the container gate, checked at deploy
  time so an owner mismatch is refused by `spawnfile up` with both uids named,
  instead of surfacing as `credential materialization failed` inside a candidate
  container that lives about fifteen seconds.

The Grok bootstrap leaf is deliberately exempt from the second gate: nothing in
the organization runtime process reads it (root copies it for the auth gateway,
which alone holds the Grok realm), so pinning it to the organization uid would
refuse deployments that work today.

Materializing the credential host-side instead of checking it is not available:
copying it to a file owned by uid 2000 needs `CAP_CHOWN`, and the host gate
refuses a root caller by design.

## Optional Codex terminal policy

`runtime.options.codex_policy: workspace-no-network` is supported only for
Codex with `execution.sandbox.mode: workspace`. It lowers to the canonical
`engine.codexSandbox` contract. Daimon pins the terminal sandbox, disables
terminal network and web search, and exposes declared MCP and memory tools
without Pi's unrestricted filesystem/shell tools. Omission preserves legacy
behavior. This option does not make claims about filesystem read isolation;
trusted MCP servers retain their declared host capabilities.

## Optional attention policy

`attention.ts` validates `runtime.options.attention` and lowers its snake_case
fields into the public runtime's camelCase agent policy. Explicit opt-in defaults
to eight messages and 12,000 bytes; omission preserves single-message turns.
Per-agent execution/token ceilings use the runtime fuse epoch and remain beneath
the shared runtime ceiling. The selected image must attest the pinned contract;
never silently emit this policy for an older runtime. Spawnfile does not implement
the queue, disposition tools, budget accounting, or execution authority.
- Container targets publish per-agent workspace/runtime home/skill roots from the same configured agent paths, Grok included.

`grokWorkerSkills.ts` mirrors Daimon 0.2.2's `parseAgentSkills`,
`grokWorkerSkillsSha256` and `renderGrokWorkerSkillsTree`, pinned to
Daimon-rendered `DAIMON_GROK_WORKER_SKILLS_SAMPLES` like the profile mirror.
`config.ts` hands each skill-declaring Grok agent's skills to the broker
render as `grokSkillsByNodeId`; a Grok agent with none is absent there, so its
registration, `service.json` and provisioning stay byte-identical. The layout
is deliberately outside the contract manifest (Daimon's choice), so the
manifest pin does not move. A `skillsSha256` in `service.json` needs a Daimon
>= 0.2.2 broker: the 0.2.1 parser refuses the unknown key and the whole broker
fails to start. `grokSkillsSupport.ts` therefore refuses a skill-declaring Grok
agent while `runtimes.yaml` pins Daimon < 0.2.2 (from its
`<version>-<commit>` tag), and any skill Daimon's parser would refuse, in
`preflightAgent` (`spawnfile validate`), as a compile error diagnostic and in
`createDaimonContainerTargets`. The local runtime identity carries no version,
so it does not lift the guard.

`engines.ts` resolves the engine vocabulary shared by compilation, auth and
training from the packaged manifest. `contractManifestSchema.ts` exports the v6 and v7
structural JSON Schemas; `engineDescriptorSchema.ts` validates descriptors and
their cross-field relationships. v5 uses the generated
`engine-descriptors.json`/`.sha256` and `engineDescriptors.generated.ts`, produced
by `scripts/generate-daimon-engine-descriptors.ts` from static Git objects at the
registry's exact pin; CI reproduces them. Keep this mirror for v5 compatibility
and the literal broker/realm ABI types and schemas. The active v7 inventory
comes directly from `engines` in the manifest. Engine selection follows capabilities and staging roles, while
omission defaults, historical wire identities and compiler admission stay local
policy. Training providers own subscription transport and engine-broker grants;
training/services owns durable slot freshness. Presence in the runtime inventory
does not imply verified training containment.

`contractManifest.ts` also reads Daimon's optional organization wake text bound:
a manifest whose `consumedConfigFields` ends in `host.maxWakeTextBytes` must
publish that integer in its v2 host schema (minimum Daimon's 16,384-byte
default), and its maximum becomes `maxWakeTextBytesCeiling`. A manifest without
the field parses as before and has no ceiling.

`wakeTextBound.ts` owns runtime option `max_wake_text_bytes` (integer, at least
16,384): an organization's `host.maxWakeTextBytes` is the widest any agent
declares, emitted only when the pinned manifest declares the field and the
value fits its ceiling. Training judges declare it (`JUDGE_MAX_WAKE_TEXT_BYTES`,
192 KiB: a reflection prompt carries the instructions plus two 64 KiB history
projections). Production agents leave it unset, so their config is unchanged.

It reads the optional per-agent CLI turn bound the same way: a manifest whose
`consumedConfigFields` ends in `agents[].engine.turnTimeoutMs` (after the wake
text field when both are present) must publish that integer in its v2 agent
engine schema, and its minimum and maximum become `turnTimeoutMsBounds`.

`operations.ts` registers optional drain, compiled readiness, recording, usage
and artifact evidence. `drain.ts` implements the running host's admission
protocol. `readiness.ts` pairs the emitted receipt path with strict verification.
`artifactEvidence.ts` preserves historical mount ids, paths and rotation
limits. Native ledger parsing lives in `usageLedger.ts` and
`usageRequestLedger.ts`. Release sequencing, deployment reconciliation and
artifact egress remain in their shared callers.
