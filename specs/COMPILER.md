# Spawnfile Compiler v0.1

This document is the implementation companion to `SPEC.md`.

`SPEC.md` defines the canonical source format. This file defines the reference compiler shape for v0.1 so the project can move into implementation.

Related specs: `CONTAINERS.md` (container compilation), `SURFACES.md` (portable communication surfaces), `RUNTIMES.md` (runtime registry and version pinning), `STATUS.md` (static/live status and operational diagnostics).

---

## Goals

The v0.1 compiler should do four things well:

- load a Spawnfile graph deterministically
- resolve effective runtime and execution configuration
- hand resolved nodes to runtime adapters
- emit stable runtime-native outputs, generated team-context artifacts, container artifacts, and a machine-readable compile report

It should not try to solve packaging, publishing, deployment orchestration, runtime-native channel setup, or runtime coordination in v0.1. The compiler does not inject custom MCP tools, proxy/router processes, or team-internal RPC mechanisms except for compiler-owned generated MCP services required to preserve explicitly declared Spawnfile systems such as `memory`.

The compiler has a write-only runtime boundary. It may write generated files, config, env files, mounted credential stores, generated secrets, and future explicit operator-triggered updates. It must not read spawned runtimes, containers, runtime homes, or agent workspaces to discover identity, infer organization state, rewrite rosters, or maintain live coordination state. `spawnfile status --live` is a separate read-only diagnostic command defined in `STATUS.md`; its observations never feed back into compiler identity or roster generation.

---

## Compiler Pipeline

The reference pipeline is:

1. Parse the root `Spawnfile`.
2. Validate local schema and file references.
3. Walk the manifest graph through `members[*].ref` and `subagents[*].ref`.
4. Detect cycles and incompatible duplicate references.
5. Resolve effective `runtime` and `execution` for every graph node.
6. Resolve `description` for every agent node (from manifest or derived from `workspace.docs.identity`).
7. Resolve workspace, skills, and environment inheritance context for each concrete agent.
8. Resolve declared memory banks and concrete member access.
9. Resolve schedule lowering constraints.
10. Build a normalized intermediate representation.
11. Group resolved nodes by runtime.
12. Invoke runtime adapters.
13. Resolve team representatives, team-context files, roster files, and team-network artifacts.
14. Merge generated files into compiled workspaces.
15. Place or point to generated team-context orientation through each runtime's system-instruction surface when possible.
16. Attach compiler-owned capability outcomes and warning diagnostics.
17. Enforce policy after report augmentation.
18. Generate container artifacts from adapter container metadata.
19. Emit `spawnfile-report.json`.

The compiler should operate on resolved IR, not on raw YAML, after the graph phase.

---

## Graph Rules

### Node Identity

Graph nodes are keyed by canonical manifest path.

This is intentionally simple for v0.1:

- one manifest path = one logical node
- repeated refs are allowed only if they resolve identically

If the same manifest path resolves to different effective `runtime` or `execution` values in one compile graph, compilation should fail.

### Stable Node IDs

The compiler should expose a stable node id separate from the internal manifest-path key.

Recommended rule:

- start from `<kind>:<name>`
- if that collides within one compile run, append a short hash of the canonical manifest path

Examples:

- `agent:analyst`
- `team:research-cell`
- `agent:assistant#4f2a9c1d`

Output directory names should use the slug portion of that id.

### Edges

There are two edge kinds:

- `team_member`
- `subagent`

The compiler should preserve edge kind in the IR because adapters may treat them very differently.

### Cycles

Cycles are invalid in v0.1.

Examples that must fail:

- team A includes team B and team B includes team A
- agent A includes subagent B and subagent B includes subagent A
- any mixed cycle across teams and subagents

---

## Effective Resolution

The canonical resolution rules for runtime, execution, and other surfaces are defined in `SPEC.md` sections 2.4, 2.5, 3.4, and 4.4. This section covers implementation notes beyond what the spec defines.

### Runtime Normalization

`runtime` should be normalized internally to:

```yaml
runtime:
  name: openclaw
  options: {}
```

even when authored as a shorthand string. This normalization happens once during graph loading so that adapters always receive a consistent shape.

### Resolution Implementation

The compiler resolves effective configuration during graph walking, not as a separate pass. Each node's effective runtime, execution, `workspace.docs`, `workspace.resources`, `workspace.skills`, `environment`, and schedule are computed when the node is first visited, and the result is cached by canonical manifest path with a fingerprint to detect conflicting resolutions.

---

## Intermediate Representation

The compiler should normalize manifests into two node types and one plan.

Resolved IR is not Spawnfile authoring syntax. The examples below use compiler field names after canonical `workspace.*`, `environment.*`, `shared.workspace.*`, and `shared.environment.*` declarations have been resolved. Fields such as `docs`, `workspaceResources`, `skills`, `mcpServers`, `env`, `secrets`, and `packages` MUST NOT be accepted as top-level authored manifest fields.

### Resolved Agent

```yaml
kind: agent
id: agent:analyst
source: /abs/path/to/Spawnfile
runtime:
  name: openclaw
  options: {}
execution:
  model:
    primary:
      provider: anthropic
      name: claude-sonnet-4-5
      auth:
        method: api_key
surfaces:
  discord:
    access:
      mode: allowlist
      users:
        - "987654321098765432"
    bot_token_secret: DISCORD_BOT_TOKEN
  telegram:
    access:
      mode: allowlist
      users:
        - "123456789"
    bot_token_secret: TELEGRAM_BOT_TOKEN
  slack:
    access:
      mode: allowlist
      users:
        - "U1234567890"
    app_token_secret: SLACK_APP_TOKEN
    bot_token_secret: SLACK_BOT_TOKEN
docs: []
workspaceResources: []
skills: []
mcpServers: []
env: {}
secrets: []
packages: []
subagents: []
```

### Resolved Agent (additions)

The resolved agent IR also includes:

```yaml
description: "Research analyst that finds, evaluates, and synthesizes information"
```

`description` is the agent's short summary. If the manifest does not declare one, the compiler derives it from `workspace.docs.identity` by extracting the first non-empty paragraph, truncated to 200 characters. If no `workspace.docs.identity` is declared, the description is left empty.

### Resolved Team

```yaml
kind: team
id: team:research-cell
source: /abs/path/to/Spawnfile
description: "Research team that finds, analyzes, and writes up findings"
docs: []
workspaceResources: []
shared:
  env: {}
  mcpServers: []
  secrets: []
  packages: []
  skills: []
members: []
mode: swarm
lead: null
external: []
networks: []
```

Note: `mode`, `lead`, `external`, and `networks` are top-level team fields, not nested under `structure`. Team manifests do not carry an `auth` field in the current v0.1 contract.

### Compile Plan

```yaml
root: /abs/path/to/Spawnfile
nodes: []
edges: []
runtimes:
  openclaw:
    nodeIds: []
  picoclaw:
    nodeIds: []
```

The important property is that adapters receive resolved nodes, never unresolved inheritance logic.

---

## Team Roster Compilation

When compiling a team, the compiler generates context-scoped team artifacts after resolving all member nodes and after runtime adapters emit their base files.

### Compilation Steps

1. Resolve each member's `description` from the agent manifest's `description` field, or derive it from `workspace.docs.identity` if available.
2. Build membership-context records keyed by `(agent-source, team-source, member-slot-id)`. The same agent source may fill several team roles without merging those contexts.
3. Resolve the representative interface for nested team slots using `external`, `lead`, and swarm fallback.
4. Resolve `workspace.resources`, `workspace.skills`, and `environment` for each concrete member from team-local and direct inheritance, preserving the manifest scope that declared each resource so team-shared backing storage can be scoped to that team.
5. Resolve team memory banks and concrete member access. Team memory banks apply to all direct member slots by default and may be restricted by `memory[*].access.members`. A child-team slot expands only to that team's concrete representatives; its other members never receive the parent bank. Resolution also canonicalizes store, index, consolidation, and retention defaults before any runtime adapter sees the plan.
6. Resolve team networks. Moltnet parent-room members that name child-team slots expand only to the child team's selected concrete representatives.
7. Emit a generated resource plan that lists each resource's declared mount, concrete agent-visible link path, backing path, and sharing mode.
8. Emit a generated memory plan that lists each concrete agent's accessible memory banks, backing store, persistence mode, index intent, consolidation mode, retention policy, and adapter transport (`direct`, `mcp`, `degraded_mcp`, `degraded`, or `unsupported`).
9. Generate namespaced direct-membership `TEAM.md` files under `.spawnfile/team-contexts/<team-context-key>/TEAM.md`.
10. Generate context-scoped roster YAML under `.spawnfile/rosters/<team-context-key>.yaml`.
11. Generate representative parent-context `TEAM.md`, rosters, team cards, `.spawnfile/team-contexts.yaml`, and `.spawnfile/team-contexts.md` for selected representatives.
12. Emit root `TEAM.md` and `.spawnfile/roster.yaml` aliases only when a compiled agent has exactly one direct team membership.
13. Build coordination-graph diagnostics for each emitted team-context roster.
14. Build schedule-wake capability diagnostics for declared schedules against adapter wake contracts.
15. Attach compiler-owned capability outcomes before policy enforcement.

### Roster Schema

```yaml
team: research-cell
mode: hierarchical
lead: orchestrator
self: researcher
context_kind: direct

members:
  orchestrator:
    role: lead
    description: "Coordinates the research team, assigns tasks, synthesizes results"
    surfaces: [moltnet, slack]
    addresses:
      moltnet:
        local_lab:
          fqid: "molt://local_lab/agents/orchestrator"
          rooms: [research-room]
      slack:
        user_id: "U1234567"
  writer:
    role: member
    description: "Writes reports and articles from research findings"
    surfaces: [moltnet]
    addresses:
      moltnet:
        local_lab:
          fqid: "molt://local_lab/agents/writer"
          rooms: [research-room]
```

Roster entries carry context-scoped derivable per-surface `addresses`. The compiler does not synthesize routed endpoints. Moltnet addresses are derivable. Slack, Discord, Telegram, and WhatsApp addresses appear only when the agent manifest declares the corresponding `surfaces.<name>.identity` field. Portable HTTP addresses never appear because `surfaces.http` is not part of the alpha surface schema.

The roster is a per-member view:

- `self` identifies which member this roster belongs to. The self agent does not appear in `members`.
- `role` is `lead` for the team lead, `member` for everyone else. For nested team entries, `role` is `team`.
- `description` comes from each agent's resolved description.
- In `hierarchical` mode, non-lead members only see the lead in their roster. The lead sees all members.
- In `swarm` mode, all members see all other members.

For nested team members, the inner team appears as a single entry with `role: team`, its own description, a team card path, and selected representatives. The outer team does not see the inner team's full internal roster.

### Context Artifacts

Every direct membership receives:

```text
.spawnfile/team-contexts/<team-context-key>/TEAM.md
.spawnfile/rosters/<team-context-key>.yaml
```

Representative agents also receive parent-context artifacts:

```text
.spawnfile/team-contexts.yaml
.spawnfile/team-contexts.md
.spawnfile/team-contexts/<team-context-key>/TEAM.md
.spawnfile/rosters/<team-context-key>.yaml
.spawnfile/team-cards/<team-context-key>/<parent-member-slot-id>.md
```

`TEAM.md` is emitted literally from the team's `shared.workspace.docs.system` source document. It bypasses runtime document-role mapping so it does not replace the agent's own system instructions. The compiler must not merge several `TEAM.md` files.

`EmittedFile` remains a plain file-output contract:

```ts
interface EmittedFile {
  path: string;
  content: string;
  mode?: number;
}
```

Team-context discoverability uses runtime adapter metadata after files are emitted:

```ts
interface RuntimeSystemInstructionSurface {
  resolvePath(input: { node: ResolvedAgentNode }): string;
  placement: "append_pointer" | "append_inline" | "replace_generated_block";
}
```

The compiler performs this placement as post-processing. If a runtime cannot expose a system-instruction surface, it reports `team.context_orientation` as degraded or unsupported. Merely placing `.spawnfile/team-contexts.md` adjacent to runtime files is not enough when the runtime has a system-instruction surface.

### Team Network Lowering

Team networks are provider-backed organizational communication topology. Moltnet is the current provider.

Rules:

- A parent team's `networks[].rooms[].members` list may name direct agent member IDs,
  direct child-team member IDs, or a scoped `<remote-network-id>:<agent-id>` member
  backed by a pairing included in that room's federation stance. Scoped remote
  members lower directly to Moltnet membership and never synthesize a local attachment.
- Direct child-team IDs expand through the child team's representative chain, not to arbitrary descendants.
- The compiler synthesizes Moltnet room attachments for selected representatives because the parent room is declared organization membership, not a proxy.
- Moltnet member IDs are direct member slot IDs and must be unique across different canonical agent sources in the reachable nested team graph. Reusing the same member id is valid only when every duplicate resolves to the same canonical agent source.
- The compiler resolves each concrete generated attachment into a process-group key and emits Moltnet node configuration using `MoltnetNode` topology where possible.
- Default process-group key is one concrete agent.
- The same Moltnet network-id may be reused across teams. Compatible duplicate attachments for the same `(network_id, member_id)` merge rooms; incompatible duplicates fail compilation.
- Moltnet `reply` policy is `auto | never` in this alpha. `manual` is rejected or normalized out before generated config.
- For each `(process group, network URL, network id, auth mode, token class)` tuple, one `MoltnetNode` may carry multiple attachments; different tuples require separate nodes.

#### Moltnet Server/Auth/Store Lowering

- A server-bearing declaration owns its network server and is normalized by `(provider, server.mode, server.url, server.listen, store, auth, pairings, managed server flags)` identity.
- A nested declaration may omit `server` only when the same reachable organization graph contains a compatible server-bearing declaration for that network id. Ownerless declarations contribute rooms and attachments but never server processes, configs, or secrets.
- The compiler resolves effective server owners in a deterministic first pass, then merges rooms and attachments in a second pass. Equivalent declaration order therefore produces the same server plan. Missing owners and conflicting server-bearing declarations are validation errors; compatible repeated owners preserve one effective server plan.
- `server.mode: managed` lowerings generate a server config and a managed server process slot under the local lifecycle graph.
- `server.mode: external` generates client/node config only.
- Managed server config requires:
  - explicit `server.listen`
  - required `server.store`
  - required `server.auth`
- `server.store.kind` is mapped to Moltnet `storage` semantics:
  - `sqlite` + configured or default `path`
  - `json` + configured or default `path`
  - `postgres` + `dsn_secret`
  - `memory`
- Durable `sqlite`/`json` stores emit `container.persistent_mounts[]` with `lifecycle: "exclusive-reattach"`; `spawnfile run` and `spawnfile up` mount them as Docker named volumes whose names depend on the deployment lineage, never the run id. A declared `persistence.name` is used verbatim.
- Generated open-mode agent token directories emit `container.persistent_mounts[]` with the same `exclusive-reattach` lifecycle, so first-claim credentials survive container replacement.
- The generated entrypoint refuses to start when a path in `container.persistent_mounts[]` is not an actual mount point, naming the mount id, the path, and the volume to attach. `SPAWNFILE_ALLOW_EPHEMERAL_STATE=1` opts out.
- Secret-backed store fields (postgres DSN secret) are materialized into private runtime files at startup.
- Auth token materialization is always private and source-controlled outputs never include inline token values.
- In managed mode, `server.auth.tokens[]` drives server config; each token is emitted as a secret-backed token entry using declared secret names and scopes.
- `server.auth.client` is normalized into one of `token_id`, `token_env`, or `token_path` and rejected if more than one is set.
- `server.auth.mode` mapping:
  - `none`: no client auth emitted.
  - `bearer`: emits each generated node's resolved attachment credential. A managed attachment may select its own declared token with `surfaces.moltnet[].auth.token_id`; an attach-capable `server.auth.client` remains the fallback when it is valid for that member. When `server.auth.agent_registration: open` is declared without a client credential, generated node/client config lowers to `auth_mode: open`, `registration: open`, and per-agent writable token paths.
  - `open`: emits `auth_mode: open`, `registration: open`, and per-agent writable token paths unless a static token client source is provided.
- `server.auth.public_read` and `server.auth.agent_registration` lower into native Moltnet auth config without changing generated node room authority.
- Per-agent writable token paths are derived from the compiled agent slug and Moltnet member id so the generated `MoltnetNode` and generated `.moltnet/config.json` point to the same durable credential file.
- Managed bearer `server.auth.client` requires `token_id`; the referenced server-level client or operator token must include `write` and at least one of `attach` or `observe`.
- Managed bearer `surfaces.moltnet[].auth.token_id` resolves independently per attachment. The referenced token must use exactly `[attach, write]`, or `[attach, observe, write]` for a Daimon attachment, and must bind exactly one `agents` entry equal to the attachment's resolved Moltnet member ID.
- A Daimon `MoltnetNode` attachment keeps the resolved Moltnet member ID in `agent.id` and emits the compiled Daimon host identity separately as `runtime.agent_id`; the bridge uses only the latter for Daimon wake requests and result matching.
- Managed and external open static token mode requires `static_token: true` on the configured client source.
- `server.pairings` entries are materialized into managed server config and rejected on non-managed networks.
- Relay pairing credentials lower independently to `pairings[].relay.token`; the pairing credential still lowers to `pairings[].token`. Both remain environment patches and are never rendered into source artifacts.
- `networks[].rooms[].federation` lowers to the native Moltnet room stance.
  Lists are validated against the effective managed server pairings; omitted
  stances lower to explicit `none` whenever pairings are configured.
- Managed `server.human_ingress`, `server.direct_messages`, `server.debug_events`, `server.console.analytics`, `server.trust_forwarded_proto`, and `server.allowed_origins` lower directly into the Moltnet native server config.
- `networks[].rooms[].visibility` and `networks[].rooms[].write_policy` lower directly into native Moltnet room config after representative expansion. Member expansion still controls concrete room membership; room write policy controls who may send.

### Coordination Diagnostics

For every emitted team-context roster with more than one visible concrete participant, the compiler builds a coordination graph. Nodes are visible concrete participants. Edges are shared declared coordination surfaces: a shared agent surface key in that context, or a shared team-network room after representative expansion.

The compiler reports warnings, not errors, when a visible concrete participant has no edge to another visible participant, when the whole cross-member graph has no edges, or when one concrete agent has the same surface binding tuple mapped to multiple team contexts. These diagnostics belong in `spawnfile-report.json`.

### Compile Report

The compile report should include `team.roster` for context-scoped roster emission and should attach warning diagnostics to the affected team node.

---

## Adapter Contract

Runtime adapters should implement the smallest interface that can work across all current runtimes.

### Required Adapter Operations

- `compileAgent`
  - required
- `compileTeam`
  - optional
- `validateRuntimeOptions`
  - optional but recommended

### Suggested Interface

```yaml
compileAgent(input):
  files: []
  capabilities: []
  diagnostics: []

compileTeam(input):
  files: []
  capabilities: []
  diagnostics: []
```

Where:

- `files`
  - emitted files relative to the node output directory
- `capabilities`
  - per-capability outcomes
- `diagnostics`
  - warnings and errors discovered by the adapter

Adapters may also expose `systemInstructionSurface` metadata so compiler post-processing can place or point to generated team-context orientation. The resolver returns a runtime-output-relative path for the concrete agent, not a static global path.

### Team Lowering Rule

The compiler should assume this default:

- every agent node is always compilable independently by its runtime adapter
- team-level compilation is optional and adapter-dependent

That means:

- if a team's relevant members all belong to one runtime and the adapter supports teams, `compileTeam` may emit native team artifacts
- if a team spans multiple runtimes, the compiler should still compile the member agents and report any loss of native team semantics

This keeps multi-runtime teams possible without requiring a universal native team primitive.

---

## Output Layout

The default output root for v0.1 should be `./.spawn`.

Within that root, the compiler should emit:

```text
.spawn/
├── Dockerfile
├── entrypoint.sh
├── .env.example
├── container/
│   └── rootfs/
│       └── var/lib/spawnfile/instances/...
├── runtimes/
│   ├── openclaw/
│   │   ├── agents/
│   │   │   └── analyst/
│   │   └── teams/
│   │       └── research-cell/
│   └── picoclaw/
│       └── agents/
│           └── researcher/
└── spawnfile-report.json
```

Rules:

- one directory per runtime
- one stable directory per compiled node
- agent and team outputs are separated
- container artifacts are always emitted at the root for the full resolved graph
- the report file is always emitted at the root

If a runtime adapter emits nothing for a team node, the report should still record the attempted lowering and capability outcomes.

---

## Status View Projection

`spawnfile view` and `spawnfile status` share one declared-graph projection. Status MUST NOT build a second resolver over raw YAML.

The `OrganizationView` projection should carry enough declared information for static status:

- team and agent tree shape
- member slots, leads, representatives, and external members
- runtime names and runtime options
- workspace doc roles
- workspace skills
- workspace resources with id, mount, mode, and sharing
- environment packages
- MCP server names and transports
- execution model provider/name/auth method, without credential material
- schedule kind and expression
- declared surfaces and scopes
- team networks, rooms, and declared/expanded membership
- declared memory banks with id, store kind, persistence, index modes, consolidation mode, retention mode, and accessible member slots
- policy mode and `on_degrade`

Renderers stay pure. Status computes observations separately and passes them to the shared tree renderer through subject-keyed annotations. Subject keys SHOULD use compile node ids where available (`agent:<id>`, `team:<id>`) and provider-specific keys for non-node subjects (`network:moltnet:<network-id>`, `room:moltnet:<network-id>:<room-id>`, `runtime-instance:<instance-id>`, `deployment-unit:<unit-id>`).

---

## Compile Report

The report should be JSON by default and written to `spawnfile-report.json`.

### Top-Level Shape

```json
{
  "spawnfile_version": "0.1",
  "root": "/abs/path/to/Spawnfile",
  "generated_at": "2026-06-10T00:00:00.000Z",
  "output_directory": "/abs/path/to/project/.spawn",
  "compile_fingerprint": "sf1:9c4e2b...",
  "nodes": [],
  "diagnostics": [],
  "container": {}
}
```

Top-level report rules:

- `generated_at` is a UTC timestamp for stale-compile diagnostics.
- `output_directory` is the absolute compile output root.
- `compile_fingerprint` is a stable fingerprint of the compile output used by deployment records and drift detection.
- The report MUST NOT include secret values, generated token values, or secret-bearing Moltnet config patches.

### Memory Report Extension

The container compile report should include `container.memory` when any manifest
declares `memory`.

```json
{
  "container": {
    "memory": [
      {
        "id": "self",
        "declaring_node_id": "team:luna-self",
        "accessible_node_ids": ["agent:luna-representative", "agent:luna-shadow"],
        "store": {
          "kind": "sqlite",
          "path": "/var/lib/spawnfile/memory/luna-self/self/memory.sqlite",
          "persistence": "durable",
          "persistent_mount_id": "memory-var-lib-spawnfile-memory-luna-self-self"
        },
        "index": {
          "lexical": { "enabled": true, "engine": "sqlite_fts" },
          "vector": { "enabled": false },
          "graph": { "enabled": false },
          "rerank": { "enabled": false }
        },
        "consolidation": { "mode": "disabled" },
        "retention": { "forgetting": "manual" },
        "transport_by_node_id": {
          "agent:luna-representative": "direct",
          "agent:luna-shadow": "mcp"
        }
      }
    ]
  }
}
```

Rules:

- The memory report is sanitized: it may include generated container paths and
  secret names, but never secret values, raw memory content, tool results, or
  model outputs.
- Durable sqlite/json memory stores emit matching `container.persistent_mounts[]`
  entries.
- `persistent_mount_id` is a logical mount identifier. Deployment managers
  derive concrete volume names per deployment, not from creator host paths.
- `transport_by_node_id` MUST use `direct`, `mcp`, `degraded_mcp`,
  `degraded`, or `unsupported`.
- When an adapter uses generated MCP, the generated server name must be
  compiler-owned and must not appear as an author-declared MCP dependency.
  OpenClaw and PicoClaw v0.1 use `mneme-<memory-id>` for file-backed banks in
  awake mode when the id is unique for that agent, and append a compiler-owned
  source discriminator when two declaring manifests expose the same memory id.
- Daimon connects one durable file-backed bank per agent through its in-process
  Mneme tools. A supported `memory[].consolidation.schedule` becomes a separate
  `memory.dreamSchedule` on the selected bank when the image attests that
  capability. Ordinary work uses the agent's own schedule. The compile report
  identifies scheduled consolidation that the image or bank cannot support.
- `status` may report memory capability, mount presence, index mode, and last
  probe status, but it MUST NOT read message bodies or raw memory content.

### Node Entry Shape

```json
{
  "id": "agent:analyst",
  "kind": "agent",
  "source": "/abs/path/to/Spawnfile",
  "runtime": "openclaw",
  "runtime_ref": "v2026.3.13-1",
  "runtime_status": "active",
  "output_dir": "runtimes/openclaw/agents/analyst",
  "capabilities": [],
  "diagnostics": []
}
```

### Capability Entry Shape

```json
{
  "key": "execution.model",
  "outcome": "supported",
  "message": ""
}
```

### Canonical Capability Keys

The compiler should use these keys by default:

- `workspace.docs.identity`
- `workspace.docs.soul`
- `workspace.docs.system`
- `workspace.docs.memory`
- `workspace.docs.heartbeat`
- `workspace.docs.extras.<name>`
- `workspace.skills.<name-or-ref>`
- `mcp.<name>`
- `memory`
- `memory.<memory-id>`
- `execution.model`
- `execution.sandbox`
- `agent.schedule`
- `workspace.resources`
- `workspace.skills`
- `environment`
- `agent.subagents`
- `team.members`
- `team.mode`
- `team.lead`
- `team.external`
- `team.memory`
- `team.memory.<memory-id>`
- `team.roster`
- `team.context_orientation`
- `team.representatives`
- `team.networks`
- `team.networks.<provider>`
- `team.networks.<provider>.<network-id-key>`
- `team.shared`
- `team.shared.workspace`
- `team.shared.environment`
- `team.nested`
- `surfaces.<name>.identity`

Adapters may add runtime-specific keys under:

- `runtime.options.*`
- `runtime.native.*`

Those keys are informative, not part of the portable core.

### Container Report Extension

The compile report may include a `container` object describing the generated container artifacts for the full compile graph.

At minimum, this should cover:

- generated root files (`Dockerfile`, `entrypoint.sh`, `.env.example`)
- installed runtimes
- internal runtime ports and published host ports as separate data
- required model/runtime secrets
- runtime instance config/home/workspace paths
- runtime instance `node_ids`, using compile `NodeReport.id` values
- effective model auth methods per runtime instance
- persistent mounts and workspace resource backing/link paths
- sanitized Moltnet node/server plan summaries, including network ids, room ids, server mode, listen/published ports, and auth mode names

The container report is the bridge from compile output to `STATUS.md` deployment records. Runtime instance ids, node ids, and port splits MUST be stable enough for status to answer "which unit hosts this agent?" without inspecting runtime state.

---

## Recommended Validation Phases

Validation should happen in three layers:

### 1. Static Validation

- YAML validity
- required fields
- path existence
- basic enum checks
- duplicate names and ids

### 2. Graph Validation

- cycle detection
- duplicate node resolution conflicts
- runtime resolution
- team mode/lead/external references
- team representative resolution
- team network member references
- duplicate Moltnet `member_id` detection across reachable nested teams, allowing duplicates only when they resolve to the same canonical agent source
- skill `requires.mcp` resolution
- duplicate `workspace.resource` IDs and overlapping agent-visible mounts within each concrete agent context
- duplicate workspace resource identities within inherited resource sets and incompatible shared resource definitions
- `team.networks[].server` normalization checks (mode/store/auth/client/path/token/pairings compatibility)
- `team.networks[].server` mode/auth/store/dms and pairings compatibility checks
- schedule lowering checks against declared adapter wake contracts
- memory bank id uniqueness, store/index/consolidation/retention normalization, access member references, and generated-memory MCP name reservation

### 3. Adapter Validation

- runtime option validation
- runtime-native config constraints
- capability preservation checks

This split will make error reporting much easier to keep sane.

---

## Container Compilation

After adapters emit runtime-specific files, the compiler generates container artifacts at the output root.

See `CONTAINERS.md` for the full spec. The key rule is:

- one compile = one container
- the Dockerfile and entrypoint are derived from adapter-provided container metadata
- all agents, subagents, and team members in the compile graph share a single container

This is part of the main compile pipeline, not a separate authoring step.

### Moltnet Team Conversation E2E

Compiler unit tests are not sufficient to prove that emitted team-network artifacts can coordinate at runtime. Spawnfile v0.1 requires an opt-in, release-gating Moltnet conversation E2E for the team-network contract.

The E2E should compile, build, and run a fixture with a parent team, nested child teams, explicit child representatives, a parent Moltnet room, and at least one representative that also belongs to its own child-team room. It must verify behavior through Moltnet room history rather than runtime stdout:

- parent room membership is exactly the direct parent agent plus selected child representatives
- non-representative descendants are absent from the parent room
- a real agent-to-agent exchange occurs in the parent room using `moltnet send`
- the same representative can also answer in its child room
- room history contains expected sentinels and compiled Moltnet member IDs
- failures print Docker logs and relevant room histories

Slack, Discord, Telegram, and WhatsApp do not require equivalent team-chat E2Es for this contract because Spawnfile only carries their declared identity/roster metadata. Moltnet is the provider Spawnfile provisions and lowers.

### Operational Docker E2E

Compiler unit tests are also not sufficient to prove that `spawnfile up`
materializes a working organization. Spawnfile v0.1 requires an opt-in
operational Docker E2E for schedule, Moltnet, and workspace-resource behavior.

The operational E2E should run `spawnfile up` on a deterministic fixture and
verify the running container rather than only inspecting compile output:

- a managed Moltnet server starts and passes health checks
- the runtime starts and exposes its local API inside the container
- the agent's Moltnet node registers and attaches to the declared room
- a cron schedule wakes the agent through runtime-native scheduling
- agent-owned workspace resources are linked inside the agent's runtime working directory
- team-shared workspace resources are linked inside the agent's runtime working directory
- `spawnfile status --live` can read the detached deployment record, see the container unit, run runtime health probes, and inspect managed Moltnet metadata without reading message bodies
- model credentials are not required for the smoke path

## Coverage Targets

Compiler and adapter verification should target feature behavior, not statement/line counts.

At minimum for v0.1:

- 90% coverage of feature-behavior scenarios for schedules, resources, roster generation, and team-network lowering.
- Line-based metrics are allowed for tooling only and are not an acceptance gate by themselves.
- Any behavior in `specs/` not covered by tests is a blocker for feature completion.

---

## Deferred For Later Versions

These should stay out of the core compiler architecture for v0.1:

- package builders
- publish flows
- lockfile and reproducibility records
- runtime-native auth bootstrap
- runtime-native chat features outside declared portable surfaces
- multi-container orchestration (Docker Compose, Kubernetes, etc.)

---

## First Fixtures

Before building adapters, the compiler should be tested against three canonical source projects:

1. Single agent
   - one runtime
   - docs, skills, MCP, execution
2. Agent with subagents
   - inherited runtime
   - merged execution
3. Multi-runtime team
   - direct members on different runtimes
   - shared skills/MCP
   - team with mode and lead

If these three fixtures compile cleanly and produce stable reports, the v0.1 foundation is strong enough to start adapters.
