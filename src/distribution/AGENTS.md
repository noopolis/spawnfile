# Distribution Guide

This folder owns the distribution report and image-contract artifacts for published Spawnfile images, per [`specs/DISTRIBUTION.md`](../../specs/DISTRIBUTION.md).

## Structure

```text
src/distribution/
├── index.ts                     # Barrel for distribution exports
├── types.ts                     # Distribution report schema and image-contract constants
├── buildDistributionReport.ts   # Pure report builder and image-label factory
├── fingerprint.ts               # Stable compile fingerprint over the path-free report
├── imageRef.ts                  # Image reference grammar and implicit-mode detection rules
├── distributionReportSchema.ts  # Zod parser for untrusted extracted reports
├── tarReader.ts                 # Adversarial single-file tar extraction (size cap, no symlinks)
├── extractImage.ts              # Helper-container report extraction with cleanup
├── dockerRunner.ts              # Shared spawn-based docker command runner
├── preflight.ts                 # Model-auth and required-secret admission
├── imageHost.ts                 # Select runtime hooks before image replacement
├── imageRuntimeAuth.ts          # Shared import checks and image credential mounts
├── consumeImage.ts              # up <image-ref> orchestration
├── consumeImageSupport.ts       # Name/volume derivation and env resolution
├── consumeImageTypes.ts         # ConsumeImageUpOptions, shared with lower layers without loading the orchestration
├── projectImageView.ts          # DistributionReport to OrganizationView projection
├── renderImageInterface.ts      # Static status <image-ref> interface renderer
├── projectName.ts               # Manifest-name to label-slug normalization
└── *.test.ts                    # Tests next to the modules they cover
```

## Rules

- The distribution report is the public interface of a published image. It must stay secret-free (names only, never values) and creator-host-path-free (no project roots, output directories, or node source paths). Tests enforce both.
- When recording is on, carry `recording` (keep, protected memory/recording mount IDs and portable agent facts) and
  portable `workspace_git_resources`/`workspace_bundles` pins for image up/release.
  Their IDs are agent-visible resource IDs; retain compiled `agent_node_ids` and
  `declared_by` so equal IDs/digests with different commits remain distinguishable. Omit all three fields when recording is off;
  omit source URLs, cache paths and other private compile metadata from image pins.
  If recording fails after home publication, report the failure and keep the published
  container; retire the previous one as on success. Never roll back a published record's container.
- This folder is pure: no filesystem access, no compiler imports. The compiler projects its plan/report data into the structural input types defined here.
- The fingerprint is computed over the report body excluding `generated_at`, so identical compiles fingerprint identically across machines and times.
- Frozen contract values (`spawnfile.distribution-report.v1`, `spawnfile.image.v1`, the in-image report path) live in `types.ts` and change only with a contract version bump.
- Image up (also used by drained release) verifies the old container stopped, then
  captures activation on a later clock tick immediately before starting the replacement.
  Record creation time is informational; resource lookup uses activation time.
  A removed failed candidate records its inexact activation/rollback interval before
  restoring the predecessor. Reuse the existing home-record listing for publication's
  predecessor context so recording-off adds no reads.
- Candidate startup gets the full readiness budget (default 600 seconds,
  overridable via `SPAWNFILE_CANDIDATE_READINESS_TIMEOUT_MS`) even if Docker
  marks a running process unhealthy during initialization. Only running and
  healthy (or a container without a health check) passes; terminal or unknown
  health state fails. Deployment diagnostics must finish before candidate removal.
