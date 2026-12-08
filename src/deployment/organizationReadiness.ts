import { types as nodeTypes } from "node:util";
import { z } from "zod";

/** The organization-readiness record: its shape, schema and parser. Reconciliation lives in organizationReady.ts. */
export const ORGANIZATION_READY_VERSION = "spawnfile.organization-ready.v1" as const;

export const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/u;
const FINGERPRINT = /^sf1:[a-f0-9]{12}$/u;
const DIGEST = /^sha256:[a-f0-9]{64}$/u;

const codes = [
  "organization_ready",
  "external_moltnet",
  "compiled_evidence_missing",
  "unit_unavailable",
  "unit_restarted",
  "probe_unavailable",
  "identity_mismatch",
  "topology_mismatch",
  "probe_timeout",
  "probe_cancelled"
] as const;

export type OrganizationReadyCode = (typeof codes)[number];
export type OrganizationReadyState = "ready" | "pending" | "failed" | "cancelled";

export interface OrganizationReadiness {
  readonly version: typeof ORGANIZATION_READY_VERSION;
  readonly run_id: string | null;
  readonly compile_fingerprint: string;
  readonly unit_id: string;
  readonly world_binding_digest: string | null;
  readonly state: OrganizationReadyState;
  readonly code: OrganizationReadyCode;
  readonly reason?: string;
}

interface ExactOrganizationReadinessInput {
  readonly code: OrganizationReadyCode;
  readonly compileFingerprint: string;
  readonly runId: string | null;
  readonly state: OrganizationReadyState;
  readonly unitId: string;
  readonly worldBindingDigest: string | null;
  readonly reason?: string;
}

export interface OrganizationReadinessProbeData {
  readonly runtimeReceipts?: ReadonlyMap<string, string>;
  readonly configs: ReadonlyMap<string, string>;
  readonly attachmentReceipts?: ReadonlyMap<string, string>;
  readonly networks: readonly {
    readonly healthOk: boolean;
    readonly id: string;
  }[];
  readonly worldBindings: string | null;
}

type PlainRecord = Record<string, unknown>;

export const isPlainRecord = (value: unknown): value is PlainRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.getPrototypeOf(value) === Object.prototype && !nodeTypes.isProxy(value);

const organizationReadinessObjectSchema = z.object({
  code: z.union([
    z.literal("organization_ready"), z.literal("external_moltnet"),
    z.literal("compiled_evidence_missing"), z.literal("unit_unavailable"),
    z.literal("unit_restarted"), z.literal("probe_unavailable"),
    z.literal("identity_mismatch"), z.literal("topology_mismatch"),
    z.literal("probe_timeout"), z.literal("probe_cancelled")
  ]),
  compile_fingerprint: z.string(),
  run_id: z.string().nullable(),
  state: z.union([
    z.literal("ready"), z.literal("pending"), z.literal("failed"), z.literal("cancelled")
  ]),
  unit_id: z.string(),
  version: z.literal(ORGANIZATION_READY_VERSION),
  world_binding_digest: z.string().nullable(),
  reason: z.string().min(1).max(512).optional()
}).strict().superRefine((result, context) => {
  if (!FINGERPRINT.test(result.compile_fingerprint)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["compile_fingerprint"], message: "invalid fingerprint" });
  }
  if (!ID.test(result.unit_id)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["unit_id"], message: "invalid unit id" });
  }
  if (result.run_id !== null && !ID.test(result.run_id)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["run_id"], message: "invalid run id" });
  }
  if (result.world_binding_digest !== null && !DIGEST.test(result.world_binding_digest)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["world_binding_digest"], message: "invalid digest" });
  }
  if (!validStateCode(result.state, result.code)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["state"], message: "invalid state/code combination" });
  }
  if (result.state === "ready" && result.run_id === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["state"], message: "ready requires run_id" });
  }
});

export const organizationReadinessSchema = z.preprocess(
  (value) => isPlainRecord(value) ? value : null,
  organizationReadinessObjectSchema
);

export const exact = (value: unknown, fields: readonly string[]): PlainRecord | null => {
  if (!isPlainRecord(value)) return null;
  const keys = Object.keys(value);
  return keys.length === fields.length
    && keys.every((key) => fields.includes(key))
    && fields.every((field) => Object.hasOwn(value, field))
    ? value
    : null;
};

export const sameSet = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length
  && new Set(left).size === left.length
  && new Set(right).size === right.length
  && left.every((entry) => right.includes(entry));

export const create = (input: ExactOrganizationReadinessInput): OrganizationReadiness => ({
  code: input.code,
  compile_fingerprint: input.compileFingerprint,
  run_id: input.runId,
  state: input.state,
  unit_id: input.unitId,
  version: ORGANIZATION_READY_VERSION,
  world_binding_digest: input.worldBindingDigest,
  ...(input.reason ? { reason: input.reason } : {})
});

const validStateCode = (state: OrganizationReadyState, code: OrganizationReadyCode): boolean =>
  (state === "ready" && code === "organization_ready")
  || (state === "pending" && [
    "external_moltnet", "compiled_evidence_missing", "unit_unavailable", "unit_restarted", "probe_unavailable"
  ].includes(code))
  || (state === "failed" && ["identity_mismatch", "topology_mismatch", "probe_timeout"].includes(code))
  || (state === "cancelled" && code === "probe_cancelled");

export const parseOrganizationReadiness = (value: unknown): OrganizationReadiness => {
  const parsed = organizationReadinessSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`invalid ${ORGANIZATION_READY_VERSION}`);
  }
  const result: OrganizationReadiness = {
    code: parsed.data.code,
    compile_fingerprint: parsed.data.compile_fingerprint,
    run_id: parsed.data.run_id,
    state: parsed.data.state,
    unit_id: parsed.data.unit_id,
    version: ORGANIZATION_READY_VERSION,
    world_binding_digest: parsed.data.world_binding_digest,
    ...(parsed.data.reason ? { reason: parsed.data.reason } : {})
  };
  return result;
};

