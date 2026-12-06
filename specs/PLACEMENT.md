# Agent Placement Across Machines

Status: design, not yet implemented.

This specification defines how Spawnfile compiles, deploys, observes, exports,
and tears down a single organization whose agents run across multiple machines
while participating in the same Moltnet networks and the same Simfile world.

## Related Specifications and Extended Sections

This design extends existing contracts without weakening cross-repo boundaries
or breaking single-target projects:

| Spec | Sections Extended | Relationship |
|---|---|---|
| [SPEC.md](SPEC.md) | §0.2 Portable Surface, §2.1.1 Workspace Resources, §2.3.1 Memory Banks, §2.6 Communication Surfaces, §2.7 Environment Inputs, §3.1 Agent Schema, §4.2-§4.4 Team Schema, §4.6 Team Networks, §9.1 CLI | Adds optional logical `placement` declarations on agents, teams, and managed Moltnet servers; keeps host addresses out of portable source. |
| [COMPILER.md](COMPILER.md) | Graph Rules, Effective Resolution, Intermediate Representation, Team Network Lowering, Compile Report | Partitions resolved runtime instances and managed networks into deterministic placement units; fails closed on cross-host local-only shared state. |
| [CONTAINERS.md](CONTAINERS.md) | Environment and Secrets, Moltnet Storage and Secret Materialization, Detached Deployment Records, Docker Targets, Docker Labels | Builds one image per placement unit at that unit's target architecture; reuses `com.spawnfile.unit` labels and per-unit target recording. |
| [DISTRIBUTION.md](DISTRIBUTION.md) | Image Contract §3 Network binding contract, Deployment Record v2 | Reuses `SPAWNFILE_NETWORK_<ID>_URL` and `SPAWNFILE_NETWORK_<ID>_TOKEN[_<MEMBER>]` for remote units and `spawnfile.deployment.v2` per-unit `target` overrides. |
| [STATUS.md](STATUS.md) | Command Modes, Status Model, Deployment Records, Docker Targets And Recovery, Runtime Probe Contract, Moltnet Status | Extends `spawnfile status --live` to inspect each unit on its recorded target independently without falling back to the local daemon. |
| [TARGETS.md](TARGETS.md) | Target CLI, Capability discovery, Composed-lifecycle client inputs, T6 Trusted-operator secret backend, Auth-owned target-secret private store contract, T7 Opaque organization attachment, T8 World-service lifecycle, World-only readiness query, Post-activation first-tick query, T9 Evidence-volume export | Extends target preparation, per-target secret grants, topology attestation, and composed lifecycle contracts from one target to an ordered target set. |
| [CAUSAL.md](CAUSAL.md) | §1 Purpose, §2 Envelope shape, §3 Field rules, §4 Reconciliation states, §5 Divergence detail, §6 What lives where | Preserves `noopolis.causal-event.v1` unchanged; specifies cross-machine collection, declared stream finals, and partial-export reconciliation in Stele. |
| [ECOSYSTEM_RUNTIME_BOUNDARIES.md](ECOSYSTEM_RUNTIME_BOUNDARIES.md) | §1 Non-Negotiable Invariant, §2.1-§2.6 Authority By Project, §3 Autonomous Runtime Flow, §4 Senses, Actions, And MCP, §5 Determinism Without Scripted Agents, §6 Enforcement Gates A-F, §7 Change Review Checklist | Enforces strict ownership across all seven sibling repos when an organization spans multiple machines. |

---

## 1. Problem, Goals, and Boundaries

Today Spawnfile compiles an organization into one container image and deploys it
to one Docker target (local daemon, `--context <name>`, or `DOCKER_HOST`). That
works when every agent shares one machine, but real societies mix hardware and
trust zones:

- one agent on a LAN workstation with a GPU and local models (`provider: local`);
- another agent on a cloud VM with fast external API access or public ingress;
- another agent (and the operator console) on the operator's laptop.

All of these agents belong to one Spawnfile organization, converse in the same
Moltnet rooms, and act inside the same Simfile world.

### Goals

1. **Zero breaking changes.** An organization that declares no placement compiles
   and runs as a single unit on one target with byte-identical v1 lifecycle
   contracts.
2. **Portable manifests, local bindings.** Authored Spawnfiles declare logical
   placement names (for example `gpu-lab`, `cloud-eu`, `laptop`), never
   hostnames, IP addresses, SSH usernames, or machine-local Docker context names
   (`SPEC.md` §0.2).
3. **Least-privilege secrets per machine.** Each target receives only the model,
   surface, MCP, and Moltnet member credentials required by the agents placed on
   that target, using `TARGETS.md` T6 and `$SPAWNFILE_HOME/auth/target-secrets`.
4. **CLI-only Simfile composition.** Simfile still drives a multi-machine
   composed run exclusively through Spawnfile's public CLI and versioned receipts
   (`ECOSYSTEM_RUNTIME_BOUNDARIES.md` §1, §2.2), never touching remote Docker
   daemons or SSH directly.
5. **Unchanged causal wire contract.** Ledgers from every machine reconcile
   through `noopolis.causal-event.v1` and Stele without wall-clock ordering or
   synthesized edges (`CAUSAL.md` §3-§4).

### Ecosystem Boundary Ownership

Per `ECOSYSTEM_RUNTIME_BOUNDARIES.md` §2 and §7 (Change Review Checklist) and
the root ecosystem `AGENTS.md`:

| Project | Responsibility Under Multi-Machine Placement | Explicit Prohibition |
|---|---|---|
| **Spawnfile** | Declares logical placements, partitions compilation into units, binds operator targets, partitions and materializes per-target secrets, runs multi-target deploy/start/stop/status/export, and attests multi-target topology. | MUST NOT proxy live Moltnet HTTP/WebSocket/SSE traffic or world MCP/JSON traffic (`ECOSYSTEM_RUNTIME_BOUNDARIES.md` §2.1, Gate B, Gate E). |
| **Moltnet** | Stays pure message transport: authenticates participants by bearer token, carries rooms/DMs, and exports transcripts. | Knows nothing about machines, Docker contexts, or placement groups. Never owns wakes, ticks, or lifecycle. |
| **Simfile** | Runs the deterministic world clock and mechanics on its world sidecar; delegates multi-machine org lifecycle strictly through Spawnfile's public CLI and versioned receipts; collects exported artifacts and applies verdict policy to Stele's result. | NEVER deploys containers, inspects Docker, opens SSH sessions, reads placement bindings, or slows/stops the world clock when a remote machine disconnects (Gate C). |
| **Daimon** | Runs one harnessed agent inside one caller-prepared workspace. | Knows nothing about the org graph or which machines other agents run on. |
| **Mneme** | Owns scoped per-agent durable memory mechanics on the unit hosting that agent. | Does not coordinate cross-machine replication in v0.1. |
| **Stele** | Pure read/verify causal reconciler over serialized `noopolis.causal-event.v1` JSONL streams. | Never performs I/O, never fetches remote files, never synthesizes missing events from dead machines (Gate F). |

---

## 2. Authoring Placement in Spawnfile Manifests

Placement separates **authored logical topology** (committed in Spawnfile YAML)
from **operator target bindings** (local to the deploying machine or CI runner).

### 2.1 Logical Placement Names

A placement name is an identifier slug matching `^[a-z][a-z0-9-]{0,62}$`
(lowercase ASCII letters, digits, and hyphens; starts with a letter; max 63
characters). It names a logical execution group, such as `laptop`, `gpu-lab`, or
`cloud-eu`.

Reserved names:

- `default`: the implicit placement assigned to every agent, team, and managed
  network when no `placement` field is declared.

### 2.2 Manifest Declarations

Placement MAY be declared in four places, extending `SPEC.md` §3.1, §4.2, §4.3,
and §4.6:

1. **Root team placement catalog (`placements`, optional, root team only):**
   declares the allowed logical placement names for the organization and
   optional portable requirements (such as `gpu: true` or `arch: amd64`).
2. **Team default (`shared.placement`, optional, any team):** assigns a default
   placement to direct members of that team.
3. **Team member slot override (`members[].placement`, optional, any team):**
   places a specific member slot (useful when one reusable agent project fills
   two different slots in different placements, per `SPEC.md` §4.3).
4. **Agent manifest (`placement`, optional, any agent):** declares an agent's
   own preferred placement.
5. **Managed Moltnet server (`networks[].server.placement`, optional, managed
   servers only):** declares which placement hosts the managed Moltnet server.

```yaml
# Root team manifest excerpt (SPEC.md §4.2 extension)
placements:
  laptop:
    description: "Operator workstation and control hub"
  gpu-lab:
    description: "LAN machine with local GPU inference"
    requires:
      gpu: true
  cloud-eu:
    description: "Cloud VM with stable egress"

shared:
  placement: laptop

members:
  - id: coordinator
    ref: ./agents/coordinator
  - id: vision-analyst
    ref: ./agents/vision-analyst
    placement: gpu-lab
  - id: publisher
    ref: ./agents/publisher
    placement: cloud-eu

networks:
  - id: studio
    provider: moltnet
    server:
      mode: managed
      placement: laptop
      listen:
        bind: 0.0.0.0
        port: 8787
      store:
        kind: sqlite
      auth:
        mode: bearer
        # ...
```

### 2.3 Precedence and Nested-Team Inheritance

Resolution for a concrete agent membership follows strict precedence (first
present wins), preserving `SPEC.md` §4.3-§4.4 nested-team boundaries:

1. Direct parent team's `members[].placement` on the member slot.
2. The agent manifest's own `placement`.
3. The direct parent team's `shared.placement`.
4. Fallback: `default`.

Nested-team rules (consistent with `SPEC.md` §4.4):

- An outer team's `shared.placement` MUST NOT propagate automatically across a
  nested team boundary into the child team's inner members.
- Setting `placement` on a member slot whose `ref` is a nested team sets the
  default placement for that nested team's direct members ONLY when the child
  team does not declare its own `shared.placement`, and does not override an
  inner member's explicit slot or agent `placement`.
- A reusable agent project referenced in two teams (`SPEC.md` §4.3) that
  resolves to two different placements is rejected in v0.1 because one concrete
  agent identity (`agent:<id>`) MUST execute in exactly one placement unit so
  its Daimon/Mneme causal streams remain single-writer (`CAUSAL.md` §3).
  Distinct member slots referencing distinct agent projects may be placed on
  different machines.

### 2.4 Managed Moltnet Server Placement

For each managed Moltnet network (`server.mode: managed`, `SPEC.md` §4.6):

- If `server.placement` is declared, that placement hosts the single managed
  Moltnet server container/process for that network.
- If `server.placement` is omitted:
  - When all concrete agents resolve to a single placement `P`, the managed
    server defaults to `P` (which is `default` for existing projects).
  - When concrete agents resolve to two or more distinct placements and
    `server.placement` is omitted, compilation MUST fail with a validation error
    requiring an explicit `server.placement` (never silently guessing which
    machine hosts the shared room state).
- For `server.mode: external`, `server.placement` MUST NOT be present (an
  external server is not provisioned by Spawnfile).

### 2.5 Manifest Field Reference: Defaults and Failure Behavior

| Field | Scope | Type | Default | Failure Behavior |
|---|---|---|---|---|
| `placements` | Root team only | Map of `<slug>` to `{ description?, requires? }` | Omitted (single implicit `default` placement) | Validation error (exit 2) if declared on an agent or nested team, if empty (`{}`), if a key fails `^[a-z][a-z0-9-]{0,62}$`, if unknown keys appear, or if it declares more than 16 placements. |
| `placements.<name>.description` | Root team | Non-empty string (max 256 chars) | Omitted | Validation error (exit 2) if empty, non-string, or exceeds 256 bytes. |
| `placements.<name>.requires.gpu` | Root team | Boolean | `false` | Validation error (exit 2) if non-boolean. At preflight/deploy, if `true` and the bound target does not declare/prove GPU runtime support (for example Docker NVIDIA/CDI runtime or explicit operator capability attestation), preflight fails before mutation (exit 1). |
| `placements.<name>.requires.arch` | Root team | `"amd64" \| "arm64"` | Any architecture | Validation error (exit 2) if outside allowed enum. At preflight/deploy, if the bound target's Docker daemon architecture does not match, preflight fails before mutation (exit 1). |
| `shared.placement` | Team | Placement slug | Omitted (falls back to `default`) | Validation error (exit 2) if invalid slug or not present in root `placements` (when root `placements` is declared). |
| `members[].placement` | Team member | Placement slug | Omitted (inherits agent `placement` or `shared.placement`) | Validation error (exit 2) if invalid slug, unknown when root `placements` is declared, or conflicts across multiple memberships of the same concrete agent. |
| `placement` | Agent | Placement slug | Omitted (inherits `shared.placement` or `default`) | Validation error (exit 2) if invalid slug or unknown when root `placements` is declared. |
| `networks[].server.placement` | Managed Moltnet | Placement slug | The sole placement if org has 1 placement; required otherwise | Validation error (exit 2) if declared on `server.mode: external`, if invalid/unknown slug, if conflicting across repeated compatible server declarations (`SPEC.md` §4.6), or if omitted when the resolved org spans 2 or more placements. |

If root `placements` is omitted, any `placement` reference on an agent, team, or
managed server MUST either be omitted (resolving to `default`) or be explicitly
listed in root `placements`; referencing an undeclared placement name without a
root `placements` catalog fails validation (exit 2) to catch typos early.

### 2.6 Backwards Compatibility

When a project omits `placements` and every `placement` field:

- Every agent and managed network resolves to the single placement `default`.
- The compiler emits the exact single-container layout defined in `CONTAINERS.md`.
- `spawnfile up`, `down`, `status`, `artifacts export`, and all `spawnfile target`
  verbs run on the single target and emit v1 receipts unchanged.

---

## 3. Operator-Local Target Bindings

Because Spawnfile manifests are portable and checked into git, machine-specific
connection details live outside authored manifests in an operator-local
**placement bindings** document (or private stdin target configuration for
composed runs).

### 3.1 Binding Modes

1. **Standalone CLI (`spawnfile up`, `build`, `run`, `down`, `status`):**
   - `--placements <file>` points to a local JSON or YAML placement bindings
     file (never committed to source; recommended under `.spawn-local/` or
     `$SPAWNFILE_HOME/placements/`).
   - For quick two-machine overrides without a file, repeatable
     `--placement-context <placement>=<docker-context>` MAY bind contexts when
     no extra reachability overrides are needed, and conflicts with
     `--placements` (exit 2).
   - For single-placement (`default`) projects, existing `--context <name>` and
     `DOCKER_HOST` continue to work unchanged.
   - Passing `--context <name>` on a multi-placement project without
     `--placements` fails with exit 2 (never silently collapsing a multi-machine
     org onto one host unless the operator passes explicit
     `--collapse-placement-to-context <name>` for local debugging, which records
     a degraded capability warning).
2. **Composed Lifecycle CLI (Simfile -> Spawnfile):**
   - Multi-target private configurations travel exclusively through `--config -`
     on standard input (`TARGETS.md` "Target CLI"), using a strict versioned
     stdin envelope `spawnfile.multi-target-config.v1` mapping each placement
     name to its private target config and transport reachability metadata.
   - Neither Simfile's public requests nor Spawnfile's public receipts ever
     carry Docker contexts, hostnames, SSH URIs, IP addresses, or secrets.

### 3.2 Operator Placement Bindings Schema (`spawnfile.placement-bindings.v1`)

```yaml
version: spawnfile.placement-bindings.v1
targets:
  laptop:
    context: default
    auth_profile: personal
    transport:
      kind: overlay
      moltnet_advertise:
        studio: https://100.64.0.10:8787
      world_advertise: https://100.64.0.10:9443
  gpu-lab:
    context: gpu-box-ssh
    auth_profile: gpu-local
    capabilities:
      gpu: true
    transport:
      kind: overlay
      moltnet_endpoints:
        studio: https://100.64.0.10:8787
      world_endpoint: https://100.64.0.10:9443
  cloud-eu:
    context: hetzner-eu-1
    auth_profile: cloud-prod
    transport:
      kind: overlay
      moltnet_endpoints:
        studio: https://100.64.0.10:8787
      world_endpoint: https://100.64.0.10:9443
```

### 3.3 Binding Field Reference: Defaults and Failure Behavior

| Field | Type | Default | Failure Behavior |
|---|---|---|---|
| `version` | Literal `"spawnfile.placement-bindings.v1"` | Required (no default) | Exit 2 if missing or unsupported version. |
| `targets` | Map of `<placement-slug>` to target binding | Required (no default) | Exit 2 if empty, if any required resolved placement from the project is missing, or if an entry names an unknown placement not present in the compiled plan. |
| `targets.<p>.context` | Docker context name (string) | Mutually exclusive with `host` | Exit 2 if neither `context` nor `host` is set, or if both are set. Preflight fails (exit 1) if the Docker context does not exist, cannot be inspected, or has a drifted `endpoint_fingerprint` on redeploy (`STATUS.md`). |
| `targets.<p>.host` | Docker host URI (e.g. `ssh://...`) | Mutually exclusive with `context` | Exit 2 if malformed or combined with `context`. Preflight fails (exit 1) if daemon unreachable. |
| `targets.<p>.auth_profile` | Local Spawnfile auth profile name | Inherits CLI `--auth-profile` (or `null` if omitted) | Preflight fails (exit 1) if named profile does not exist or lacks required secrets/imports for the agents placed on `<p>`. |
| `targets.<p>.env_file` | Absolute path to operator env file | Inherits CLI `--env-file` (or `null`) | Exit 2 if relative path or unreadable file. Never written into public receipts; recorded only as path on project deployment record per `STATUS.md`. |
| `targets.<p>.capabilities.gpu` | Boolean | `false` | If `placements.<p>.requires.gpu` is `true` and this is `false` (or daemon lacks GPU runtime), preflight fails (exit 1). |
| `targets.<p>.transport.kind` | `"local" \| "lan_tls" \| "overlay" \| "tunnel" \| "insecure_lan_http"` | `"local"` for single-target; REQUIRED (no default) when 2+ targets are bound | Exit 2 if omitted on a multi-target deployment or outside enum. `"insecure_lan_http"` is rejected (exit 2) unless `--allow-insecure-lan-http` is explicitly passed and is ALWAYS rejected in sealed/composed runs. |
| `targets.<p>.transport.moltnet_advertise` | Map `<network-id>` -> URL | Required on the target hosting a managed Moltnet server when any satellite placement exists | Exit 2 if missing for a hosted managed network with remote satellites, if URL is not valid, or if scheme is `http://` when `transport.kind` is not `insecure_lan_http` or `tunnel` (loopback-terminated tunnel). |
| `targets.<p>.transport.moltnet_endpoints` | Map `<network-id>` -> URL | Defaults to the hosting target's `moltnet_advertise[<network-id>]` | Enables split-horizon addressing (Section 4.3). Exit 2 if URL is invalid or violates transport TLS policy. |
| `targets.<p>.transport.world_advertise` | URL | Required on the world target in a multi-target composed run | Exit 2 if missing in a multi-target composed run or violates transport TLS policy. |
| `targets.<p>.transport.world_endpoint` | URL | Defaults to the world target's `world_advertise` | Enables split-horizon addressing for world JSON/MCP endpoints. Exit 2 if invalid or violates transport TLS policy. |
| `targets.<p>.transport.tls_ca_file` | Absolute path to PEM CA bundle | System trust store | Exit 2 if relative, symlink, unreadable, or invalid PEM. Mounted read-only into the unit container for private LAN/overlay TLS verification. |

Every binding file MUST be checked for mode `0600` (or at least non-world-readable)
warning/policy and MUST NEVER contain literal secret values, API keys, or
Moltnet bearer tokens. Any field resembling a credential or embedded URL userinfo
(`https://user:pass@...`) is rejected with exit 2.

---

## 4. Networking, Reachability, and Transport Security

Multi-machine placement replaces same-container loopback and single-host Docker
bridge networks with authenticated cross-host links while keeping Moltnet
transport-only and keeping Spawnfile out of the live data plane.

```text
  [laptop: anchor unit]                   [gpu-lab: satellite unit]
  +------------------------------+        +------------------------------+
  | coordinator (daimon)         |        | vision-analyst (daimon)      |
  | managed Moltnet server       |<======>|  moltnet bridge (bearer TLS) |
  | [world sidecar (composed)]   |<======>|  world MCP/JSON (bearer TLS) |
  +------------------------------+        |  local GPU model (loopback)  |
                 ^                        +------------------------------+
                 |
                 |  encrypted overlay / reverse tunnel / LAN TLS
                 v
  [cloud-eu: satellite unit]
  +------------------------------+
  | publisher (daimon)           |
  |  moltnet bridge (bearer TLS) |
  |  world MCP/JSON (bearer TLS) |
  |  external API egress         |
  +------------------------------+
```

### 4.1 Reaching the Shared Moltnet Server

Multi-machine Moltnet wiring reuses the **Network binding contract** already
shipped in `DISTRIBUTION.md` §3:

```text
SPAWNFILE_NETWORK_<ID>_URL=<reachable Moltnet endpoint>
SPAWNFILE_NETWORK_<ID>_TOKEN_<MEMBER>=<per-member bearer credential>
```

Rules:

1. **Single server instance.** Exactly one unit (the **anchor unit** for that
   network, resolved from `networks[].server.placement`) starts the managed
   Moltnet server. Satellite units MUST NOT start an in-image managed Moltnet
   server for that network; Spawnfile sets `SPAWNFILE_NETWORK_<ID>_URL` on every
   satellite unit, triggering the existing `DISTRIBUTION.md` §3 rebind behavior.
2. **Anchor bind and exposure.** On the anchor unit, the managed Moltnet server
   publishes its port ONLY on the operator-configured private/overlay interface
   or loopback tunnel endpoint (never `0.0.0.0` on a public cloud interface
   unless explicitly configured behind TLS + bearer auth).
3. **Authentication requirements (fail closed):**
   - A managed Moltnet network spanned by two or more placements MUST use
     `server.auth.mode: bearer` (`SPEC.md` §4.6). Compilation MUST fail (exit 2)
     if a multi-placement organization declares `server.auth.mode: none` or
     `server.auth.mode: open` on a shared managed network without explicit
     per-member bearer tokens.
   - Every placed agent MUST receive its own distinct member token bound to
     `agents: [<canonical-member-id>]` with exact scopes (`[attach, observe, write]`
     for Daimon, `[attach, write]` for non-Daimon; `SPEC.md` §4.6).
   - No satellite unit may receive the `operator` token (`[admin, observe, write]`).
   - An external Moltnet server (`server.mode: external`) works identically:
     every unit connects directly to `server.url` (or its split-horizon
     `moltnet_endpoints[<id>]`) with its own member bearer credential.
4. **No Spawnfile relay.** Spawnfile emits the endpoint URL and secret bindings
   at startup; Moltnet's own bridge/client opens the connection directly
   (`ECOSYSTEM_RUNTIME_BOUNDARIES.md` Gate E).

### 4.2 Reaching the Simfile World Server

In a single-target composed run (`TARGETS.md` T4, T7, T8), the Simfile world
sidecar attaches solely to a private internal Docker data network with no
published ports, and agents reach its bearer-authenticated JSON and Streamable
HTTP MCP endpoints listed in `simfile.world-bindings.v1`
(`src/compiler/worldBindings.ts`).

In a multi-machine composed run:

1. **Single world authority.** The Simfile world sidecar still runs as one
   instance on one target (the **world target**, defaulting to the anchor target
   unless separately bound). World mechanics are never distributed or replicated.
2. **Direct authenticated transport, no Spawnfile proxy.** Satellite agents MUST
   connect to the world sidecar's JSON and MCP endpoints using the standard
   bearer-authenticated `simfile.world-bindings.v1` contract. Per
   `ECOSYSTEM_RUNTIME_BOUNDARIES.md` §2.1, Spawnfile MUST NOT run a
   Spawnfile-owned HTTP/MCP application proxy that inspects, queues, or replays
   world traffic.
3. **Scoped network exposure on the world target.** Instead of exposing an
   unauthenticated port on public interfaces, the world target exposes the world
   sidecar's TLS-terminated JSON/MCP listener ONLY on the attested private
   transport interface (for example the overlay network address or local tunnel
   endpoint named by `world_advertise`). The readiness and clock endpoints
   (`/v1/world/readiness` and `/v1/world/clock`) remain bound exclusively to
   container loopback `127.0.0.1` (`TARGETS.md` T8 "World-only readiness query")
   and are NEVER exposed over the cross-host listener.
4. **Per-placement world bindings lowering.** From the single canonical
   `simfile.world-bindings.v1` produced by `spawnfile auth provision`, Spawnfile
   lowers a filtered per-unit `world-bindings.json` for each placement unit:
   - Contains ONLY the `bindings[]` entries for agents placed on that unit.
   - Rewrites `json.url` and `mcp.url` to that unit's resolved `world_endpoint`
     (retaining exact path suffixes, `capability_manifest_digest`, `run_id`,
     `world_instance_id`, and `token_env`).
   - Materializes ONLY those agents' `token_env` bearer tokens on that unit.
   - Binds the canonical digest of the unit's filtered bindings into that unit's
     readiness evidence so drift fails closed.
5. **World DM participant (`external_participants`).** When the world participates
   in Moltnet DMs (`SPEC.md` §4.6 External Service Participants), it attaches to
   the shared Moltnet server using its `system:world` bearer token. DMs to and
   from satellite agents traverse Moltnet normally with no change to Moltnet or
   Simfile.

### 4.3 NAT, LAN vs Internet, and Known Networking Practices

Agents often sit behind home/office NAT, carrier-grade NAT (CGNAT), corporate
firewalls, or mixed LAN-plus-cloud topologies. Spawnfile does not invent a
custom transport protocol and does not mandate a specific vendor. Instead, it
recognizes four established networking practices via `transport.kind`:

| `transport.kind` | Known Practice | Typical Topology | Security and Reachability Rules |
|---|---|---|---|
| `overlay` | **Mesh VPN / encrypted overlay network** (peer-to-peer Layer-3 tunnel with cryptographic host identity and private overlay IPs) | Mixed laptop + LAN GPU box + cloud VM across NAT/CGNAT without opening public firewall ports | Recommended default for cross-NAT setups. Traffic is encrypted and peer-authenticated at Layer 3; TLS (`https://`) is still recommended (or required if overlay peers share a broader org mesh). |
| `tunnel` | **Reverse tunnel / bastion port forwarding** (outbound SSH remote/local forward or mutual-TLS reverse tunnel terminating on loopback) | Locked-down NAT host or temporary cloud box where installing an overlay daemon is not possible | Outbound-only connection traverses NAT; endpoints may use `https://` or loopback-bound `http://127.0.0.1:<port>` inside the host/sidecar tunnel namespace. |
| `lan_tls` | **Direct LAN with TLS (and optional mTLS)** | Laptop and GPU workstation on the same private subnet/VLAN | Requires `https://` with either a trusted CA or `tls_ca_file` mounted read-only. Plaintext `http://` is rejected. |
| `insecure_lan_http` | **Unencrypted LAN HTTP (local dev only)** | Isolated home lab prototype without TLS certs | Rejected unless operator passes `--allow-insecure-lan-http`. Always rejected in composed Simfile runs and sealed evidence runs. Still requires Moltnet `auth.mode: bearer`. |

**Split-horizon addressing** (a standard network practice where the same service
is addressed differently depending on caller vantage point) is supported by
`moltnet_endpoints` and `world_endpoint`:

- A unit colocated on the anchor machine reaches Moltnet on internal loopback or
  Docker DNS.
- A LAN GPU box may reach the anchor over its private LAN TLS address
  (`https://192.168.1.40:8787`) to avoid hairpinning traffic through the internet.
- A cloud VM reaches the same anchor over its overlay or reverse-tunnel address
  (`https://100.64.0.10:8787`).

Spawnfile does not provision overlays, SSH tunnels, DNS records, or TLS
certificates automatically; it validates reachability at preflight and fails
closed with an actionable diagnostic naming the unreachable placement and target
endpoint.

---

## 5. Compilation and Cross-Machine Invariants

Extending `COMPILER.md` and `CONTAINERS.md`:

### 5.1 Placement Partitioning

During compilation (`spawnfile compile`), after graph resolution and effective
resolution (`COMPILER.md`):

1. Every concrete agent resolves to one placement slug `p`.
2. Every managed Moltnet network resolves to one hosting placement slug `p_net`.
3. The compiler groups resolved runtime instances and managed server plans into
   an ordered set of **placement units**, sorted lexicographically by placement
   slug:
   - `unit_id`: `default` for single-placement projects (preserving existing
     naming); `placement-<slug>` for multi-placement projects.
   - `role`: `"anchor"` for a unit hosting a managed Moltnet server (or the
     sole unit); `"satellite"` otherwise.
4. Each unit receives its own output subdirectory under `.spawn/units/<unit_id>/`
   containing its own `Dockerfile`, `entrypoint.sh`, `.env.example` (scoped ONLY
   to that unit's required secrets), and filtered runtime workspaces/configs.
   For single-placement projects, the existing flat `.spawn/` layout is
   preserved unchanged.

### 5.2 Per-Unit Target Architecture

Today (`CONTAINERS.md` "Moltnet Storage and Secret Materialization"), Spawnfile
resolves one Docker context architecture (`amd64` or `arm64`) to select the
pinned `moltnet_linux_<arch>.tar.gz` from `moltnet-releases.json`.

In multi-machine placement, units frequently differ in architecture (for example
an `arm64` Apple Silicon laptop and an `amd64` Linux GPU box):

- Each unit resolves its target architecture independently from its bound Docker
  context (or `placements.<p>.requires.arch`), selects the exact pinned
  `moltnet_linux_<arch>.tar.gz` checksum from `moltnet-releases.json`, and
  records its own `spawnfile.moltnet-release-identity.v1` in the unit receipt.
- Every unit still rejects unpinned `latest` Moltnet inputs
  (`ECOSYSTEM_RUNTIME_BOUNDARIES.md` §1).

### 5.3 Fail-Closed Rules for Cross-Host Shared State

Docker named volumes and local SQLite files are host-local and cannot be mounted
simultaneously on two machines. The compiler MUST fail closed (exit 2) during
static/graph validation if a multi-placement organization declares any of the
following spanning two or more placements:

| Shared Construct (`SPEC.md` citation) | Multi-Placement Behavior | Resolution / Workaround |
|---|---|---|
| `workspace.resources` with `kind: volume` and `sharing: team` (`SPEC.md` §2.1.1, §4.2) | **Compile error (exit 2)** if members of that team resolve to 2+ placements. | Keep the team on one placement, switch to per-agent volumes (`sharing: agent`), or share artifacts through a git resource / remote MCP server. |
| Host-fed volumes (`SPEC.md` §2.1.2) shared across placements | **Compile error (exit 2)** unless scoped exclusively to members on one placement. | Declare per-placement resources or serve data over a networked MCP server. |
| Team `memory` bank with `store.kind: sqlite` (`SPEC.md` §2.3.1, §4.2) | **Compile error (exit 2)** if authorized readers/writers span 2+ placements. | Keep sharing members on one placement, use per-agent personal memory banks, or use a network-accessible memory backend once supported. |
| `environment.packages` conflicts (`SPEC.md` §2.7) | Evaluated **per unit**, not globally. Two agents on different machines MAY install different package versions cleanly. | Same-unit package conflicts still fail compilation per `SPEC.md` §2.7. |
| Moltnet `server.store` (`SPEC.md` §4.6) | Always valid: the managed Moltnet server runs on exactly one anchor unit, so its durable `sqlite`/`json` volume stays single-host and `exclusive-reattach`. | None needed. |

### 5.4 Compile Report Extension

Extending `COMPILER.md` "Compile Report" and `STATUS.md` "Compile Report
Requirements", `spawnfile-report.json` adds an optional `placement` section
(omitted for single-placement `default` projects so existing fingerprints stay
unchanged):

| Field | Type | Default | Failure Behavior |
|---|---|---|---|
| `placement` | Object | Omitted for single-placement (`default`) projects | Consumers treat absent `placement` as single-unit `default`. Unknown keys inside `placement` fail report parsing (exit 2). |
| `placement.mode` | `"single" \| "multi"` | `"single"` when `placement` is omitted | Parser rejects values outside enum or `"multi"` with fewer than 2 units (exit 2). |
| `placement.units[]` | Non-empty ordered list of unit summaries (`unit_id`, `placement`, `role`, `node_ids[]`, `runtime_instances[]`, `managed_networks[]`, `connected_networks[]`, `required_secrets[]`, `model_auth_methods`, `requires`) | Single implicit unit covering all nodes when omitted | Parser rejects duplicate `unit_id` or `placement`, unsorted entries, or any concrete agent missing from or duplicated across `units[].node_ids` (exit 2). |
| `placement.compile_fingerprint` | `sf1:<12 hex>` | Omitted when `placement` is omitted (uses top-level `compile_fingerprint`) | Covers the full multi-unit partition so moving an agent changes the fingerprint. Mismatched or malformed fingerprint fails status/deploy verification (exit 1/2). |

---

## 6. Secrets Per Target

Multi-machine placement enforces **least-privilege secret partitioning** using the
existing secret architecture in `TARGETS.md` ("Trusted-operator secret backend
(T6)" and "Auth-owned target-secret private store contract") and `SPEC.md` §2.7.

### 6.1 Partitioning Rules

The compiler computes the exact required and optional secret set for each unit
from the agents, runtimes, MCP servers, surfaces, and Moltnet attachments placed
on that unit:

1. **Model auth secrets:** Only units hosting an agent that uses `provider: openai`
   with `auth.method: api_key` receive `OPENAI_API_KEY`. A GPU unit running only
   `provider: local` with `auth.method: none` receives zero cloud model API keys.
2. **CLI credential imports (`claude-code`, `codex`, `DISTRIBUTION.md`):** Raw
   imported CLI credentials are staged ONLY on units hosting an instance that
   explicitly declares that auth method and whose target auth profile supplies
   the import. Cross-OS or cross-user incompatible imports fail preflight before
   any container starts.
3. **Moltnet secrets:**
   - The anchor unit receives the managed server token table, `store.dsn_secret`
     (if Postgres), and `pairings[].token_secret` (if federated).
   - Each satellite unit receives ONLY `SPAWNFILE_NETWORK_<ID>_TOKEN_<MEMBER>`
     for agents hosted on that satellite unit.
   - No satellite unit ever receives the operator/admin token or another unit's
     member tokens.
4. **World bearer tokens:** Each unit receives ONLY the `token_env` values for
   agents hosted on that unit.

### 6.2 Integration With `$SPAWNFILE_HOME/auth/target-secrets` (T6)

In composed runs (`TARGETS.md` T6):

1. `spawnfile auth target-secret author` writes each immutable secret version
   once under `$SPAWNFILE_HOME/auth/target-secrets/versions`.
2. For each placed target `T` that requires a secret, `spawnfile auth
   target-secret grant` issues a **separate single-claim grant** bound to that
   target's exact `(run_id, descriptor_digest, selected_target_T, scope, name)`.
3. Spawnfile executes `prepare_secret_bindings` against target `T`'s Docker
   daemon using the pinned busybox stdin USTAR writer (`TARGETS.md` T6),
   creating a read-only mode-`0444` scoped secret volume solely on target `T`.
4. **Cross-target replay protection:** Because T6 binds every grant and
   mode-`0600` authority record to `selected_target`, a grant minted for
   `gpu-lab` fails closed if presented to `cloud-eu`.
5. **Revocation:** On teardown (`cleanup_run` / `revoke_secret_bindings`),
   Spawnfile revokes grants and removes the secret writer and secret volume on
   EVERY target where secret bindings were prepared. If a target is unreachable
   during revocation, the revocation receipt marks that target `incomplete` and
   preserves the journal claim for explicit recovery (`recover_operation`).

---

## 7. Multi-Machine Lifecycle, Failure Semantics, and Receipts

### 7.1 Deploy and Start (`spawnfile up --detach`)

Startup executes in four strict phases:

1. **Phase 1: All-target preflight (read-only, zero mutations).**
   - Resolve every bound target (`select_target` / Docker context inspection),
     record its `endpoint_fingerprint` and daemon `architecture`.
   - Verify `requires.arch` and `requires.gpu` for every placement.
   - Verify all required secrets and CLI credential imports per target.
   - Verify transport policy (TLS / overlay / tunnel rules; no unauthenticated
     cross-host Moltnet; no missing `moltnet_advertise` / `world_advertise`).
   - If ANY target fails preflight, exit immediately (exit 1 for target/secret
     failure, exit 2 for invalid config) before building or starting any unit.
2. **Phase 2: Per-unit image build (or registry pull).**
   - Build each unit's image on its target Docker context (or pull digest-pinned
     images when using pre-published per-unit images) with that unit's pinned
     architecture Moltnet binary.
   - Apply the standard identifier-only Docker labels (`CONTAINERS.md` "Docker
     Labels", `STATUS.md`) to every unit container, setting
     `com.spawnfile.unit=<unit_id>`.
3. **Phase 3: Anchor-first startup.**
   - Start anchor unit(s) (hosting managed Moltnet servers) first, stamping
     `NOOPOLIS_RUN_ID` when in a tracked/composed run.
   - Wait for anchor unit container health and managed Moltnet server readiness
     within the readiness budget (`SPAWNFILE_CANDIDATE_READINESS_TIMEOUT_MS`,
     default 600s, `DISTRIBUTION.md`).
   - Run a bounded connectivity precheck from each satellite target (via an
     ephemeral or startup probe inside the satellite network namespace) to verify
     the anchor Moltnet endpoint is reachable and TLS-valid.
4. **Phase 4: Satellite startup and organization readiness.**
   - Start all satellite units concurrently (bounded concurrency) with the same
     `NOOPOLIS_RUN_ID`, `SPAWNFILE_NETWORK_<ID>_URL`, per-member tokens, and
     filtered `world-bindings.json` (if composed).
   - Verify every unit is running, healthy, and every declared agent's Moltnet
     bridge is connected to the shared server.
   - Atomically write `.spawn/deployments/<name>.json` (`spawnfile.deployment.v2`)
     ONLY after ALL units pass readiness (`STATUS.md` Deployment Records rule).

### 7.2 Partial Failure and Recovery Semantics

| Failure Point | Default Behavior | Operator / Recovery Guarantee |
|---|---|---|
| Preflight fails on any target | Abort before any Docker mutation. | Zero containers started, zero deployment record written. |
| Anchor unit fails to become ready | Stop and remove the failed anchor candidate; never start satellites. | No deployment record written; rollback preserves durable volumes. |
| Satellite unit B fails after anchor unit A and satellite unit C started | **Fail closed with rollback:** stop and remove all newly started units from this invocation (satellites first, then anchor), preserving durable/author-declared volumes. On redeploy of an existing deployment, restore previous candidate containers per `DISTRIBUTION.md` rollback semantics. | No new deployment record is written. Machine lifecycle journal (`spawnfile.lifecycle-invocation.v1`) records exact per-unit rollback results. |
| Rollback itself fails (for example target C loses network during rollback) | Mark the lifecycle invocation `ambiguous` and record surviving unit handles in the private recovery journal. | Exit 1 with explicit diagnostic naming the stranded `unit_id` and `placement`. Operator or composer retries `spawnfile down --deployment <name>` once target C returns; no silent orphan. |
| One satellite machine crashes or disconnects mid-run | Healthy units and the Simfile world clock continue uninterrupted (`ECOSYSTEM_RUNTIME_BOUNDARIES.md` Gate C). | `spawnfile status --live` reports the crashed unit as `error` without suppressing healthy units (`STATUS.md`). |
| Anchor machine (hosting Moltnet) crashes mid-run | Satellite bridges disconnect and buffer/retry per Moltnet client rules; Simfile world clock still advances on its own policy. | `status --live` reports anchor `error` and satellite Moltnet bridges `warn`/`error` (disconnected). |

### 7.3 Stop (`spawnfile down`)

1. Stop all **satellite units** first (concurrently, bounded timeout) so agents
   disconnect cleanly from Moltnet and flush local Mneme/Daimon ledgers.
2. Stop the **anchor unit(s)** last so Moltnet flushes its store and final causal
   events after satellites detach.
3. Never abort remaining targets if one target is unreachable: attempt stop on
   every unit, record every stopped unit in `units_stopped`, preserve
   author-declared volumes in `skipped_volumes` and `retained_volumes`
   (`src/deployment/downReceiptTypes.ts`), and list every unreachable/failed unit
   in `errors[]`. Exit 1 if `errors` is non-empty so the caller knows cleanup is
   incomplete.

### 7.4 Status (`spawnfile status`)

Extending `STATUS.md`:

- **Static status** (`spawnfile status [path]`) stays 100% offline and renders
  each agent's, team's, and managed network's resolved placement from source and
  compile report.
- **Live status** (`spawnfile status [path] --live --deployment <name>`) iterates
  over every unit in `spawnfile.deployment.v2`:
  - Resolves each unit's `unit.target` (falling back to record-level `target`
    only when `unit.target` is omitted, per `DISTRIBUTION.md`).
  - Checks each unit's `endpoint_fingerprint` independently; fingerprint drift
    or an unreachable daemon produces an `error` observation for that unit and
    MUST NEVER fall back to the local Docker daemon (`STATUS.md`).
  - Runs adapter probes through a per-target `DeploymentProbeGateway`
    (`docker --context <ctx> exec`), bounded by per-unit timeouts so one dead
    machine never blocks status observations for healthy machines.
  - Inspects Moltnet metadata once against the anchor unit (or external URL),
    matching live connected bridges across all placed agents.
- **Remote label recovery (`--recover --context <name>`):** recovers only the
  units present on that single context and reports missing sibling units from
  the compile report as `unknown` (never claiming a full healthy deployment from
  a partial context scan).

### 7.5 What the Receipts Record

Single-target deployments continue emitting existing v1 receipts unchanged.
Multi-target deployments use additive v2 machine contracts (or existing v2
deployment records) so strict v1 parsers never misread a multi-unit org:

| Contract | Version | New / Extended Fields | Default (Single-Target) | Failure Behavior |
|---|---|---|---|---|
| Deployment record (`DISTRIBUTION.md`) | `spawnfile.deployment.v2` (existing) | Uses existing `units[].target`, `units[].manager`, `units[].contains`, `units[].runtime_instances`; adds optional `units[].placement` (string) and `units[].role` (`"anchor" \| "satellite"`). | `units[].placement` omitted (means `"default"`); `units[].role` omitted (means `"anchor"`). | Parser rejects unknown keys or invalid placement slug (exit 2). Missing per-unit target on a multi-unit record falls back only if all units share record-level `target`; mismatched fingerprint fails closed (exit 1). |
| Up receipt (`src/deployment/upReceiptTypes.ts`) | `spawnfile.up-receipt.v2` | Adds `units[]`: each entry carries `{ unit_id, placement, role, target_handle, target_fingerprint, container_id, readiness_state, moltnet_release }` plus aggregate `organization_ready` (`spawnfile.organization-ready.v2` with per-unit readiness codes). Keeps `run_id`, `fingerprint`, `compiled_schedule`, `engines`, `organization_handoff`. | Single-target runs emit `spawnfile.up-receipt.v1` unchanged. | Any unit not `running` / `ready` fails `up` before receipt emission (exit 1); strict schema rejects missing unit entries or mismatched `run_id`. |
| Down receipt (`src/deployment/downReceiptTypes.ts`) | `spawnfile.down-receipt.v2` | Extends `units_stopped`, `retained_volumes`, `skipped_volumes`, and `errors` entries with `{ unit_id, placement, target_handle }` attribution. | Single-target runs emit `spawnfile.down-receipt.v1` unchanged. | Non-empty `errors` exits 1; partial stop still writes receipt to stdout/journal so recovery knows which units remain. |
| Export index (`src/deployment/artifactsExportTypes.ts`) | `spawnfile.export-index.v1` (or `v2` when incomplete) | In complete multi-machine exports, files are normalized under unit-qualified paths (`units/<unit_id>/...`) with `{ path, sha256, bytes, source }` so `simfile.run-manifest.v1` folds `files[]` unchanged. Adds optional `source.unit_id` and `source.placement` in `v2`, plus `missing_units[]` if any target was unreachable. | Single-target runs emit `spawnfile.export-index.v1` with existing paths. | Any unreachable unit or digest mismatch fails export (exit 1) and MUST NOT emit a "complete" export index (`CAUSAL.md` §6, Gate F). |
| Composed preparation (`TARGETS.md`) | `spawnfile.composed-preparation.request.v2` / `.receipt.v2` | Replaces single `target_selector` with `world_target_selector` plus `placement_targets[]` (each `{ placement, target_selector, auth_profile, secret_bindings[] }`); receipt returns `world_selected_target` plus `placement_resources[]` with per-target `selected_target` and T6 `secret_bindings` receipts. | Single-target composed runs continue using `v1`. | Duplicate placement names, missing required placements, or any single target failure aborts preparation before starting world or org (exit 1/2). |
| Organization handoff & topology attestation (`TARGETS.md` T7) | `spawnfile.organization-handoff.v2`, `spawnfile.target-topology-receipt.v2` | Binds the anchor unit's local data-network attachment AND the exact set of satellite unit handles, per-target `selected_target` digests, transport classes, and per-unit world-binding digests without exposing URLs, IPs, contexts, or secrets. | Single-target composed runs continue using `v1`. | `attest_topology` fails closed if any declared placement unit is missing, restarted, on a drifted target fingerprint, bound to a mismatched `world_bindings_digest`, or using disallowed `insecure_lan_http` transport. |

---

## 8. Composed Runs With Simfile

Per `ECOSYSTEM_RUNTIME_BOUNDARIES.md` §1, §2.2 and `TARGETS.md` "Target CLI",
Simfile's composed run (`simfile run ./Simfile --view`) MUST treat a
multi-machine organization as an opaque Spawnfile lifecycle controlled
exclusively through the documented CLI and versioned receipts.

### 8.1 Capability Discovery

Before mutating any target, Simfile calls:

```bash
spawnfile capabilities --json
```

When a composed run requests multi-machine placement, Simfile MUST verify that
`spawnfile.capabilities.v1` advertises `complete: true` and the multi-placement
command rows in `spawnfile.composed-lifecycle-contract-set.v2` (specifically
`prepare_composed_run` v2, `up` v2, `attest_topology` v2, `activate_topology`
v2, `artifacts export` v2, `down` v2, and `cleanup_run` v2). If absent, Simfile
fails closed before starting the world.

### 8.2 End-to-End Composed Sequence

```text
Simfile composer (zero Docker / SSH knowledge)
  |
  |-- 1. spawnfile capabilities --json
  |-- 2. spawnfile auth provision <req>               (all agents + world grants)
  |-- 3. target-config-producer | spawnfile target --config - prepare_composed_run <v2-req>
  |        -> Spawnfile selects world target + every placement target,
  |           creates data network & evidence volume on world target,
  |           prepares least-privilege T6 secret volumes on EACH target
  |-- 4. create_world_service -> start_world_service -> query_world_readiness
  |        -> proves paused pristine next_tick: 0 on world target loopback
  |-- 5. spawnfile up <project> --detach --json --lifecycle-invocation <id> ...
  |        -> Spawnfile starts anchor unit (Moltnet), then satellite units
  |           across all placed targets with NOOPOLIS_RUN_ID + lowered world bindings
  |-- 6. attach_organization                          (binds anchor + satellite handoffs)
  |-- 7. attest_topology                              (proves all targets + world isolation)
  |-- 8. activate_topology                            (releases world clock; single-use marker)
  |-- 9. query_world_clock                            (proves tick >= 1, action_count: 0)
  |-- 10. [live run: world ticks autonomously; agents act from any machine]
  |-- 11. stop_world_service -> export_evidence_volume (world target evidence)
  |-- 12. spawnfile artifacts export --json           (collects ledgers from ALL targets)
  |-- 13. Stele parse + reconcile -> Simfile verdict  (valid / invalid / incomplete)
  |-- 14. spawnfile down --json -> revoke_secret_bindings -> cleanup_run (ALL targets)
```

Key guarantees:

- **Zero host leakage:** Private target configs (Docker contexts, SSH hosts,
  overlay/LAN URLs, CA paths) are piped solely into `spawnfile target --config -`
  by the operator's config producer, never stored in Simfile's run journal or
  public receipts (`TARGETS.md` "Composed-lifecycle client inputs").
- **Activation barrier preserved:** The world sidecar stays paused at
  `next_tick: 0` until every placed unit is ready and `attest_topology` proves
  all units' bindings and world isolation. `activate_topology` still releases
  the clock through the single-use `spawnfile.world-service-activation.v1`
  marker without waiting for any agent turn (`ECOSYSTEM_RUNTIME_BOUNDARIES.md`
  §1).
- **Evidence-gated cleanup across all targets:** Per `TARGETS.md` T9, an
  incomplete evidence export from the world target OR a failed/incomplete
  artifact export from any placed agent target blocks `cleanup_run` from erasing
  unexported evidence volumes until explicit `recover_operation` succeeds.

---

## 9. Causal History and Reconciliation Through Stele

Multi-machine placement requires **no change** to the `noopolis.causal-event.v1`
wire envelope (`CAUSAL.md` §2) or Stele's pure reconciliation algorithm
(`CAUSAL.md` §4-§5). Five properties make this hold by construction:

1. **Shared `run_id` without handshake.** Spawnfile injects the identical
   `NOOPOLIS_RUN_ID` environment variable into every placed unit on every
   machine (`CAUSAL.md` §3). All four authorities (`simfile`, `moltnet`,
   `mneme`, `daimon`) stamp that `run_id` independently.
2. **Clock-skew immunity.** Different machines inevitably experience NTP drift.
   Per `CAUSAL.md` §3, `recorded_at` is diagnostics-only; Stele NEVER uses
   `recorded_at` to order events or establish trust. Ordering and causality come
   strictly from `cause_event_ids` and per-stream `emitter.seq`.
3. **Single-writer per-stream `seq` contiguity.**
   - `simfile:*` streams are emitted only by the single world sidecar.
   - `moltnet:network:<networkID>` is emitted only by the single anchor Moltnet
     server.
   - `daimon:agent:<agentId>` and `mneme:agent:<agentId>` are emitted only by
     the single placement unit hosting that concrete agent (Section 2.3 forbids
     splitting one concrete agent across two units).
   Therefore every `(run_id, system:stream_id)` counter stays strictly
   single-writer and contiguous 1..N without distributed sequence coordination.
4. **Cross-machine `cause_event_ids`.** When `simfile` (on the anchor/world
   host) emits an event or `moltnet` (on the anchor host) delivers a message
   with `event_id: moltnet:m-42`, the remote `daimon` on `gpu-lab` records
   `cause_event_ids: ["moltnet:m-42"]` on its `turn.input.submitted` event and
   propagates its `turn.output.completed` `event_id` when replying to Moltnet.
   Cross-store fact-hash checks (`CAUSAL.md` §5, such as `content_sha256`
   agreement between `moltnet:message.accepted` and `daimon:turn.input.submitted`)
   continue to verify message integrity across the network hop.
5. **Split-brain detection as defense in depth.** If an operator accidentally
   starts two rogue copies of the same agent on two machines under the same
   `run_id`, both emit `(run_id, daimon:agent:<id>, seq=1)` with different
   canonical-JSON hashes. Stele deterministically marks those events `divergent`
   (`CAUSAL.md` §4-§5).

### Multi-Target Artifact Collection and Missing-Machine Behavior

At finalize time, `spawnfile artifacts export` collects exported JSONL streams
and each authority's declared final `seq` position from every placed unit:

- Each unit's artifacts are exported into unit-qualified paths
  (`units/<unit_id>/daimon/...`, `units/<unit_id>/mneme/...`,
  `units/<unit_id>/moltnet/...`) so files from different machines never overwrite
  each other on the collecting host.
- Every unit's declared final `seq` manifest is preserved for Stele
  (`CAUSAL.md` §4: "Production callers MUST provide the final positions declared
  by each sealed authority stream").
- **Unreachable or crashed machine at export time:**
  - `spawnfile artifacts export` MUST NOT silently skip an unreachable unit
    (`CAUSAL.md` §6, `ECOSYSTEM_RUNTIME_BOUNDARIES.md` Gate F). It marks that
    unit in `missing_units[]` and returns exit 1.
  - If the operator explicitly inspects partial evidence with Stele, any event
    on a surviving machine whose `cause_event_ids` references an event from the
    missing machine resolves deterministically to `unknown` (if zero events from
    that `system` were ingested), `partial` (if other agents' `daimon` events
    exist but the referenced event is missing), or `stale` (if a declared final
    `seq` exceeds ingested `seq`). Simfile maps that result to `incomplete` or
    `invalid` per run verdict policy, never `valid`.

---

## 10. Operator Visibility and Live Run Panel Projection

An operator using the terminal (`spawnfile view`, `spawnfile status --live`) or
a visual editor (such as the Noopolis Society Builder's Live run panel) must be
able to see at a glance **which machine runs which agent** and **which machine
is healthy or degraded**, without the editor ever connecting to Docker or
Moltnet directly.

### 10.1 Static View (`spawnfile view` and Static `spawnfile status --json`)

- `spawnfile view --mode tree` displays `[placement: <slug>]` beside each agent
  and managed network when a project declares placements.
- Static `spawnfile status --json` includes each agent's resolved `placement` in
  its organization view projection so the editor can group or badge agents by
  machine before a run starts.

### 10.2 Live Run Panel Projection (`spawnfile status --live --json`)

Extending `spawnfile.status.v1` (`src/status/types.ts`, `STATUS.md`) with an
additive `placement` projection (present on multi-unit deployments; omitted or
single-unit on legacy deployments):

```json
{
  "placement": {
    "mode": "multi",
    "units": [
      {
        "unit_id": "placement-laptop",
        "placement": "laptop",
        "role": "anchor",
        "target_label": "default",
        "target_kind": "context",
        "endpoint_fingerprint": "sha256:4be91d2b0d4f3a7c99e8123400aa55cc",
        "architecture": "arm64",
        "transport_kind": "overlay",
        "state": "running",
        "agents": [
          {
            "node_id": "agent:coordinator",
            "member_id": "coordinator",
            "runtime": "daimon",
            "runtime_health": "ok",
            "moltnet_connected": true,
            "world_bound": true
          }
        ],
        "hosted_networks": ["studio"]
      }
    ]
  }
}
```

### 10.3 Projection Field Reference: Defaults and Failure Behavior

| Field | Type | Default | Failure / Degraded Representation |
|---|---|---|---|
| `placement.mode` | `"single" \| "multi"` | `"single"` | Always present when `placement` block is emitted. |
| `units[].unit_id` | String | `"default"` for single-unit | Derived deterministically from compile plan. |
| `units[].placement` | Placement slug | `"default"` | Matches authored logical placement slug. |
| `units[].role` | `"anchor" \| "satellite"` | `"anchor"` | Distinguishes Moltnet host from remote satellites. |
| `units[].target_label` | Non-secret display label (context name or sanitized host alias) | Recorded target name | MUST NOT contain SSH passwords, tokens, query strings, or absolute local paths. |
| `units[].endpoint_fingerprint` | `sha256:<32 hex>` | Recorded target fingerprint | On drift, `state` becomes `"drifted"`, severity is `"error"`, and live probes for that unit are skipped (never falling back to local Docker). |
| `units[].architecture` | `"amd64" \| "arm64" \| "unknown"` | `"unknown"` until inspected | `"unknown"` when target is unreachable. |
| `units[].transport_kind` | `"local" \| "lan_tls" \| "overlay" \| "tunnel" \| "insecure_lan_http"` | `"local"` | Surfaces insecure dev transport visibly in UI as a warning badge. |
| `units[].state` | `"running" \| "starting" \| "degraded" \| "exited" \| "unreachable" \| "drifted"` | `"unknown"` (static) | Separates **target unreachable** (control plane cannot reach machine) from **exited** (machine reachable, container stopped) and **degraded** (container running, runtime or bridge unhealthy). |
| `units[].agents[].runtime_health` | `"ok" \| "warn" \| "error" \| "unknown"` | `"unknown"` | Probe failure or timeout yields `"unknown"` or `"error"` without hiding sibling units. |
| `units[].agents[].moltnet_connected` | `boolean \| null` | `null` | `null` when Moltnet metadata is unavailable or auth is missing (`STATUS.md`); `false` when bridge disconnected. |
| `units[].agents[].world_bound` | `boolean \| null` | `null` | `null` for standalone runs without a Simfile world; `true`/`false` in composed runs. |

In the Live run panel, an editor can render either a **by-machine grouping**
(cards per unit showing machine label, arch, transport badge, and hosted agents)
or **per-agent placement badges** directly from this JSON without scraping text
or talking to Docker.

---

## 11. Worked Example: Three Agents on Three Machines

Consider an organization `field-studio` participating in a Simfile world `newsroom`
across three machines:

- **`laptop`** (operator's `arm64` laptop): hosts `coordinator` and the managed
  Moltnet server (`anchor`), plus the Simfile world sidecar during composed runs.
- **`gpu-lab`** (LAN `amd64` Linux workstation with GPU): hosts `vision-analyst`
  running a local OpenAI-compatible model (`qwen2.5-vl:32b`) with zero cloud API
  keys.
- **`cloud-eu`** (remote `amd64` cloud VM): hosts `publisher` using OpenAI API
  auth and external web search MCP.

All three machines share an encrypted mesh overlay network (`100.64.0.x`).

### 11.1 Portable Manifests (Checked Into Git)

Root team `Spawnfile.yaml`:

```yaml
spawnfile_version: "0.1"
kind: team
name: field-studio
description: "Three-machine research and publishing studio"
mode: hierarchical
lead: coordinator

placements:
  laptop:
    description: "Operator laptop and studio anchor"
  gpu-lab:
    description: "Local GPU machine for vision inference"
    requires:
      gpu: true
      arch: amd64
  cloud-eu:
    description: "Cloud VM for external publishing"
    requires:
      arch: amd64

shared:
  placement: laptop

members:
  - id: coordinator
    ref: ./agents/coordinator
  - id: vision-analyst
    ref: ./agents/vision-analyst
    placement: gpu-lab
  - id: publisher
    ref: ./agents/publisher
    placement: cloud-eu

networks:
  - id: studio
    provider: moltnet
    server:
      mode: managed
      placement: laptop
      listen:
        bind: 0.0.0.0
        port: 8787
      direct_messages: true
      store:
        kind: sqlite
        persistence:
          mode: durable
      auth:
        mode: bearer
        client:
          token_id: operator
        tokens:
          - id: operator
            secret: STUDIO_MOLTNET_OPERATOR_TOKEN
            scopes: [admin, observe, write]
          - id: coordinator
            secret: STUDIO_MOLTNET_COORDINATOR_TOKEN
            scopes: [attach, observe, write]
            agents: [coordinator]
          - id: vision-analyst
            secret: STUDIO_MOLTNET_VISION_TOKEN
            scopes: [attach, observe, write]
            agents: [vision-analyst]
          - id: publisher
            secret: STUDIO_MOLTNET_PUBLISHER_TOKEN
            scopes: [attach, observe, write]
            agents: [publisher]
          - id: world
            secret: STUDIO_MOLTNET_WORLD_TOKEN
            scopes: [attach, observe, write]
            agents: [world]
    rooms:
      - id: desk
        visibility: private
        write_policy: members
        members: [coordinator, vision-analyst, publisher]

external_participants:
  - id: world
    kind: service
    surfaces:
      moltnet:
        - network: studio
          auth:
            token_id: world
          dms:
            enabled: true
```

Key agent excerpts (zero machine addresses anywhere):

```yaml
# agents/vision-analyst/Spawnfile.yaml
spawnfile_version: "0.1"
kind: agent
name: vision-analyst
runtime:
  name: daimon
execution:
  model:
    primary:
      provider: local
      name: qwen2.5-vl:32b
      auth:
        method: none
      endpoint:
        compatibility: openai
        base_url: http://host.docker.internal:11434/v1
surfaces:
  moltnet:
    - network: studio
      auth:
        token_id: vision-analyst
      rooms:
        desk: { wake: mentions }
      dms: { enabled: true, wake: all }
```

```yaml
# agents/publisher/Spawnfile.yaml
spawnfile_version: "0.1"
kind: agent
name: publisher
runtime:
  name: daimon
execution:
  model:
    primary:
      provider: openai
      name: gpt-5-mini
      auth:
        method: api_key
surfaces:
  moltnet:
    - network: studio
      auth:
        token_id: publisher
      rooms:
        desk: { wake: all }
      dms: { enabled: true, wake: all }
environment:
  secrets:
    - name: SEARCH_API_KEY
      required: true
```

(`agents/coordinator/Spawnfile.yaml` uses `provider: anthropic`, `auth.method:
api_key`, and `token_id: coordinator`.)

### 11.2 Operator-Local Placement Bindings (Not Checked Into Git)

Stored at `.spawn-local/placements.yaml` (mode `0600`):

```yaml
version: spawnfile.placement-bindings.v1
targets:
  laptop:
    context: default
    auth_profile: laptop-studio
    transport:
      kind: overlay
      moltnet_advertise:
        studio: https://100.64.0.10:8787
      world_advertise: https://100.64.0.10:9443
      tls_ca_file: /Users/operator/.spawn-local/studio-ca.pem
  gpu-lab:
    context: gpu-box-lan
    auth_profile: gpu-box-local
    capabilities:
      gpu: true
    transport:
      kind: lan_tls
      moltnet_endpoints:
        studio: https://192.168.1.40:8787
      world_endpoint: https://192.168.1.40:9443
      tls_ca_file: /Users/operator/.spawn-local/studio-ca.pem
  cloud-eu:
    context: cloud-eu-vm
    auth_profile: cloud-eu-prod
    transport:
      kind: overlay
      moltnet_endpoints:
        studio: https://100.64.0.10:8787
      world_endpoint: https://100.64.0.10:9443
      tls_ca_file: /Users/operator/.spawn-local/studio-ca.pem
```

Notice split-horizon addressing in action: `gpu-lab` uses the direct LAN TLS
address (`192.168.1.40`) on the local subnet, while `cloud-eu` uses the mesh
overlay address (`100.64.0.10`).

### 11.3 Compiled Units and Secret Partitioning

`spawnfile compile .` emits three units with least-privilege secret separation:

| Unit | Placement | Role | Arch | Hosted Components | Secrets Materialized on Target |
|---|---|---|---|---|---|
| `placement-laptop` | `laptop` | `anchor` | `arm64` | `coordinator` (Daimon + Mneme), managed Moltnet `studio` | `ANTHROPIC_API_KEY`, Moltnet server token table (operator + actor tokens), `coordinator` world bearer token |
| `placement-gpu-lab` | `gpu-lab` | `satellite` | `amd64` | `vision-analyst` (Daimon + Mneme), Moltnet bridge | `STUDIO_MOLTNET_VISION_TOKEN`, `vision-analyst` world bearer token (NO `ANTHROPIC_API_KEY`, NO `OPENAI_API_KEY`, NO `SEARCH_API_KEY`, NO operator token) |
| `placement-cloud-eu` | `cloud-eu` | `satellite` | `amd64` | `publisher` (Daimon + Mneme), Moltnet bridge | `OPENAI_API_KEY`, `SEARCH_API_KEY`, `STUDIO_MOLTNET_PUBLISHER_TOKEN`, `publisher` world bearer token (NO `ANTHROPIC_API_KEY`, NO operator token) |

### 11.4 Cross-Machine Causal Chain

During a composed run stamped with `NOOPOLIS_RUN_ID=run-2026-12-06-001`:

1. `simfile` (world sidecar on `laptop`) emits `simfile:evt-10` (world perception
   sent via Moltnet DM or sense endpoint).
2. `moltnet` (anchor unit on `laptop`) accepts message `moltnet:msg-11` with
   `cause_event_ids: ["simfile:evt-10"]`.
3. `daimon` (`vision-analyst` on `gpu-lab`) wakes on `moltnet:msg-11`, queries
   `mneme` (`mneme:rec-12` on `gpu-lab`), runs local GPU inference, and emits
   `daimon:out-13` with `cause_event_ids: ["moltnet:msg-11", "mneme:rec-12"]`.
4. `vision-analyst`'s bridge posts its analysis to room `desk`; `moltnet` on
   `laptop` emits `moltnet:msg-14` with `cause_event_ids: ["daimon:out-13"]`.
5. `daimon` (`publisher` on `cloud-eu`) wakes on `moltnet:msg-14` and submits a
   validated world action over HTTPS MCP to `https://100.64.0.10:9443`, which
   `simfile` records as `simfile:act-15` with `cause_event_ids: ["daimon:out-15"]`.

At run end, `spawnfile artifacts export` pulls ledgers from `laptop`, `gpu-lab`,
and `cloud-eu`, writes one unified `spawnfile.export-index.v1`, and Stele
reconciles the entire 3-machine chain to `complete` with zero reliance on
machine wall clocks.

### 11.5 Operator View in the Live Run Panel

If `gpu-lab` temporarily loses Wi-Fi mid-run while `laptop` and `cloud-eu` keep
running, `spawnfile status . --live --deployment prod --json` reports:

- `placement-laptop`: `state: "running"`, `coordinator`: `runtime_health: "ok"`,
  `moltnet_connected: true`, `world_bound: true`.
- `placement-gpu-lab`: `state: "unreachable"`, `vision-analyst`:
  `runtime_health: "unknown"`, `moltnet_connected: false` (observed from anchor
  Moltnet metadata), `world_bound: true`.
- `placement-cloud-eu`: `state: "running"`, `publisher`: `runtime_health: "ok"`,
  `moltnet_connected: true`, `world_bound: true`.

The Live run panel highlights `gpu-lab` as unreachable while showing
`coordinator` and `publisher` continuing to operate normally.

---

## 12. Non-Goals

The following are explicitly out of scope for this specification:

1. **Cluster scheduler or Kubernetes replacement.** Spawnfile maps declared
   placements deterministically to operator-bound targets; it does not run a
   dynamic bin-packing scheduler, autoscaler, or failover orchestrator.
2. **Live agent migration mid-run.** Moving an agent from one placement to
   another requires recompiling and redeploying; live checkpoint-and-migrate
   across hosts is out of scope.
3. **Automatic VPN, tunnel, DNS, or certificate provisioning.** Spawnfile
   consumes operator-provided overlay, tunnel, or LAN TLS endpoints and
   validates them at preflight; it does not install or configure host networking
   software or bind to a specific VPN vendor.
4. **Distributed or multi-master Moltnet clustering.** Each managed Moltnet
   network runs on one anchor placement. Cross-organization federation already
   exists through `server.pairings` (`SPEC.md` §4.6).
5. **Distributed shared POSIX filesystems.** `sharing: team` volumes and local
   SQLite shared memory banks fail closed when split across placements rather
   than layering NFS/FUSE sync into Spawnfile.
6. **Spawnfile-owned live data proxies.** Spawnfile never relays live Moltnet
   messages or world MCP/JSON calls (`ECOSYSTEM_RUNTIME_BOUNDARIES.md` §2.1).
7. **Distributed world simulation.** The Simfile world clock and mechanics stay
   on one authoritative world sidecar (`ECOSYSTEM_RUNTIME_BOUNDARIES.md` §2.2).

---

## 13. Open Questions

1. **World sidecar TLS termination on the world target.** Today the Simfile
   world sidecar binds plain HTTP on a private internal Docker network with zero
   published ports (`TARGETS.md` T8). For cross-host satellites, should the
   world sidecar itself accept an optional TLS listener certificate via its
   scoped secret volume (keeping a single container), or should the world target
   pair it with a target-owned reverse-TLS transport sidecar (never a Spawnfile
   protocol proxy) that terminates TLS on the overlay interface and forwards TCP
   to the internal network?
2. **Multi-arch image build vs registry push/pull.** Building each unit's image
   directly on its target Docker context avoids requiring an OCI registry and
   works well for laptop + LAN GPU box + cloud VM, but requires sending build
   contexts over SSH for remote targets. Should v1 support direct per-target
   context builds as default and `--registry-prefix <ref>` (buildx/publish +
   digest-pinned pull) as an opt-in optimization?
3. **Drained release (`RELEASE.md`) across multiple units.** `spawnfile release`
   currently drains one container, replaces it, settles, and resumes. For a
   multi-unit org, should `spawnfile release` drain and update satellite units
   independently when only one unit's build-context identity changed, or require
   an org-wide coordinated drain when the anchor Moltnet unit changes?
4. **Deployment record versioning (`v2` vs `v3`).** `spawnfile.deployment.v2`
   already carries per-unit `target` and `manager` overrides (`DISTRIBUTION.md`),
   so adding optional `units[].placement` and `units[].role` could remain
   additive in `v2` or warrant `spawnfile.deployment.v3` so older v2 tooling
   fails closed instead of ignoring placement semantics. Need sign-off before
   implementation.
5. **Per-agent memory portability across redeployments.** When an operator moves
   an agent from `laptop` to `cloud-eu` between runs, its durable Mneme volume
   still resides on `laptop`. Should `spawnfile volume migrate` (an explicit
   operator command, not automatic migration) be paired with placement, or
   deferred to a separate spec?
6. **External world sidecar on a non-anchor machine.** This spec allows the
   world target to differ from the Moltnet anchor target, provided both are
   bound in `placement-bindings` and attested in `attest_topology`. Should v1
   implementation restrict composed runs to colocating the world sidecar on the
   Moltnet anchor target first to simplify topology attestation?
