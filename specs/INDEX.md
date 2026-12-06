# Specs Index

This is the map of all specification and research documents in the Spawnfile project.

---

## Normative Specs

These are the source of truth. Implementation in `src/` must stay aligned with these.

| Document | Status | Description |
|----------|--------|-------------|
| [SPEC.md](SPEC.md) | evolving | Canonical source format — manifest schema, portable surfaces, team schema with roster, policy, CLI, env substitution |
| [COMPILER.md](COMPILER.md) | evolving | Compiler pipeline, graph resolution, roster compilation, adapter contract, output layout, compile report |
| [CONTAINERS.md](CONTAINERS.md) | evolving | Container compilation — Dockerfile and entrypoint generation, run-time auth wiring, adapter container contract |
| [SURFACES.md](SURFACES.md) | evolving | Communication surfaces — platform messaging, HTTP, webhook, runtime support matrix, and lowering notes |
| [RUNTIMES.md](RUNTIMES.md) | evolving | Runtime registry model — version pinning, status tracking, adapter lifecycle |
| [STATUS.md](STATUS.md) | evolving | Operational status — static and live status, deployment records, Docker targets, runtime probes, and Moltnet metadata-only diagnostics |
| [TRAINING.md](TRAINING.md) | implemented training; production-booted Daimon trials | Canonical agent selection and versioned training-core orchestration, dry-run and source provenance |
| [DISTRIBUTION.md](DISTRIBUTION.md) | evolving | Image distribution — self-describing images, sourceless run/status, deployment record v2, publish, registry drift, and the network binding contract |
| [RELEASE.md](RELEASE.md) | evolving | Drained release — image-identity no-op, Daimon drain/resume around deploy, release ledger, image retention, failure notification |
| [CAUSAL.md](CAUSAL.md) | evolving | Causal event envelope — producer wire rules plus the shared Stele read/verify and reconciliation contract |
| [TARGETS.md](TARGETS.md) | evolving | Project-neutral target-resource public contracts and staged target-adapter boundary |
| [ECOSYSTEM_RUNTIME_BOUNDARIES.md](ECOSYSTEM_RUNTIME_BOUNDARIES.md) | normative, evolving | Cross-project runtime authority — lifecycle composition, autonomous agents, world execution, provider ownership, Stele verification, senses/actions/MCP, and enforcement gates |
| [USAGE_ACCOUNTING_DESIGN.md](USAGE_ACCOUNTING_DESIGN.md) | design, not yet implemented | Usage accounting — the `noopolis.daimon.turn-usage.v1` wire envelope, Daimon-side measurement and ledger, and Spawnfile-side transport, aggregation, and `spawnfile usage` CLI surface |
| [PLACEMENT.md](PLACEMENT.md) | design, not yet implemented | Multi-machine agent placement: portable placement declarations, operator target bindings, cross-host Moltnet and world reachability, per-target T6 secrets, composed CLI lifecycle, Stele reconciliation, and Live run panel projection |

## Research

Working notes and analysis. Informative, not normative. These inform spec decisions but are not binding on implementations.

| Document | Description |
|----------|-------------|
| [research/AUTH-NOTES.md](research/AUTH-NOTES.md) | Auth research and implementation notes — provider credentials, channel auth, CLI credential stores, and Spawnfile auth profile UX |
| [research/DIRECT-SURFACES.md](research/DIRECT-SURFACES.md) | Direct protocol surface research — `http`, `webhook`, `a2a`, shared envelope design, and future shared-network compatibility rules |
| [research/DIRECTION.md](research/DIRECTION.md) | Design direction and roadmap — consolidated findings from 21 design discussions, feature status, implementation priority |
| [research/WORKSPACE-PACKAGING.md](research/WORKSPACE-PACKAGING.md) | Agreed direction, not implemented — source directories, shared toolsets, generated packaging and per-agent tool authority |
| [research/MEMORY-BACKENDS.md](research/MEMORY-BACKENDS.md) | Portable memory-backend research and adapter tradeoffs |
| [research/RUNTIME-NOTES.md](research/RUNTIME-NOTES.md) | Per-runtime research — config surfaces, capabilities, overlap analysis, team lowering patterns, adapter strategies |

---

## Dependency Graph

```text
SPEC.md                    ← canonical schema, everything depends on this
  ├── COMPILER.md           ← how to compile what SPEC defines
  │   └── CONTAINERS.md    ← container layer on top of compiler output
  ├── SURFACES.md          ← portable communication-surface contract and runtime support matrix
  ├── RUNTIMES.md          ← which runtimes exist and how they're tracked
  └── STATUS.md            ← operational status contract over authored, compiled, deployed, runtime, and network layers

CAUSAL.md                  ← producer wire contract for simfile, moltnet, mneme,
                              and daimon; shared read/verify contract for Stele

ECOSYSTEM_RUNTIME_BOUNDARIES.md
                           ← normative ownership constraints across Spawnfile,
                              Simfile, Daimon, Moltnet, Mneme, and Stele

USAGE_ACCOUNTING_DESIGN.md ← turn-usage envelope produced by Daimon, read and
                              aggregated by Spawnfile's usage command

research/RUNTIME-NOTES.md  ← informs adapter implementation and RUNTIMES.md
research/AUTH-NOTES.md     ← informs auth/profile UX, per-model auth/endpoint config, and future surface provisioning
research/DIRECT-SURFACES.md ← informs direct `http` / `webhook` / `a2a` surface design and future shared-network compatibility
research/MEMORY-BACKENDS.md ← informs portable memory adapter choices
research/DIRECTION.md      ← consolidated design direction and roadmap from 21 discussions
```
