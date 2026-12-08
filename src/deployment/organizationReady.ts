import { createHash } from "node:crypto";

import type { OrganizationReadinessEvidence } from "../compiler/organizationReadyEvidenceTypes.js";
import { getRuntimeOperations } from "../runtime/registry.js";
import type { DockerUnitInspection } from "./dockerInspect.js";
import {
  ID,
  isPlainRecord,
  exact,
  sameSet,
  create,
  type OrganizationReadyCode,
  type OrganizationReadyState,
  type OrganizationReadiness,
  type OrganizationReadinessProbeData
} from "./organizationReadiness.js";

export {
  ORGANIZATION_READY_VERSION,
  organizationReadinessSchema,
  parseOrganizationReadiness,
  type OrganizationReadyCode,
  type OrganizationReadyState,
  type OrganizationReadiness,
  type OrganizationReadinessProbeData
} from "./organizationReadiness.js";

export interface ReconcileOrganizationReadinessInput {
  readonly evidence: OrganizationReadinessEvidence;
  readonly inspection: DockerUnitInspection | null;
  readonly record: {
    readonly compileFingerprint: string;
    readonly deploymentName: string;
    readonly runId: string | null;
    readonly unitCount: number;
    readonly unitId: string;
  };
  readonly probe: OrganizationReadinessProbeData | null;
}

const correlation = (
  evidence: OrganizationReadinessEvidence,
  record: ReconcileOrganizationReadinessInput["record"],
  state: OrganizationReadyState,
  code: OrganizationReadyCode
): OrganizationReadiness =>
  create({
    code,
    compileFingerprint: evidence.compileFingerprint,
    runId: record.runId,
    state,
    unitId: record.unitId,
    worldBindingDigest: evidence.worldBindings?.digest ?? null
  });

export const createOrganizationReadinessPending = (
  evidence: OrganizationReadinessEvidence,
  record: ReconcileOrganizationReadinessInput["record"]
): OrganizationReadiness =>
  correlation(
    evidence,
    record,
    "pending",
    evidence.hasExternalMoltnet ? "external_moltnet" : evidence.worldBindings ? "probe_unavailable" : "compiled_evidence_missing"
  );

const hash = (content: string): string =>
  `sha256:${createHash("sha256").update(content).digest("hex")}`;

const validNodeConfig = (content: string | undefined, expectedDigest: string): boolean => {
  if (!content || hash(content) !== expectedDigest) return false;
  try {
    const config = JSON.parse(content);
    return isPlainRecord(config) && config.version === "moltnet.node.v1";
  } catch {
    return false;
  }
};

const validBindings = (
  evidence: OrganizationReadinessEvidence,
  content: string | null
): boolean => {
  if (evidence.worldBindings === null) return content === null;
  if (!content || !evidence.worldBindings || hash(content) !== evidence.worldBindings.digest) return false;
  try {
    const body = exact(JSON.parse(content), ["schema", "bindings"]);
    if (!body || body.schema !== evidence.worldBindings.schema || !Array.isArray(body.bindings)) return false;
    const members = body.bindings.map((entry) => {
      const binding = exact(entry, [
        "member", "run_id", "world_instance_id", "capability_manifest_digest", "token_env", "json", "mcp"
      ]);
      const member = binding ? exact(binding.member, ["id", "principal_id"]) : null;
      return member && typeof member.id === "string" && member.principal_id === `agent:${member.id}` && ID.test(member.id)
        ? member.id
        : null;
    });
    return members.every((member) => member !== null)
      && sameSet(members as string[], evidence.worldBindings.assignments.map((assignment) => assignment.memberId));
  } catch {
    return false;
  }
};

const validRuntimeReceipts = (
  evidence: OrganizationReadinessEvidence,
  receipts: ReadonlyMap<string, string> | undefined
): boolean => {
  const expected = evidence.runtimeReceipts ?? [];
  if (!receipts || receipts.size !== expected.length) return expected.length === 0 && !receipts;
  return expected.every(({ runtime, receiptPath, expected }) => {
    const receipt = receipts.get(receiptPath);
    return receipt !== undefined && getRuntimeOperations(runtime)?.readiness?.validateReceipt(expected, receipt) === true;
  });
};

const validAttachmentReceipts = (evidence: OrganizationReadinessEvidence, receipts: ReadonlyMap<string, string> | undefined): boolean => {
  const expected = evidence.networks.flatMap((network) => network.nodes.map((node) => ({ networkId: network.id, memberId: node.memberId, path: node.receiptPath })));
  if (!receipts || receipts.size !== expected.length) return expected.length === 0;
  return expected.every((entry) => {
    try {
      const body = exact(JSON.parse(receipts.get(entry.path) ?? ""), ["version", "attachments"]); if (body?.version !== "moltnet.node-readiness.v1" || !Array.isArray(body.attachments)) return false;
      return body.attachments.length === 1 && body.attachments.every((value) => { const attachment = exact(value, ["network_id", "agent_id"]); return attachment?.network_id === entry.networkId && attachment.agent_id === entry.memberId; });
    } catch { return false; }
  });
};

export const reconcileOrganizationReadiness = (
  input: ReconcileOrganizationReadinessInput
): OrganizationReadiness => {
  const { evidence, inspection, record } = input;
  if (evidence.hasExternalMoltnet) return correlation(evidence, record, "pending", "external_moltnet");
  if (!record.runId) return correlation(evidence, record, "pending", "compiled_evidence_missing");
  if (record.unitCount !== 1 || !inspection || inspection.running !== true || inspection.exists !== true) {
    return correlation(evidence, record, "pending", "unit_unavailable");
  }
  if (inspection.restartCount !== 0) return correlation(evidence, record, "pending", "unit_restarted");
  const identity = inspection.identity;
  if (!identity) return correlation(evidence, record, "pending", "probe_unavailable");
  if (inspection.drift.length > 0 || record.compileFingerprint !== evidence.compileFingerprint
    || identity.compileFingerprint !== evidence.compileFingerprint || identity.deployment !== record.deploymentName
    || identity.project !== evidence.projectLabel || identity.runId !== record.runId
    || identity.unit !== record.unitId || identity.version !== evidence.compileVersion) {
    return correlation(evidence, record, "failed", "identity_mismatch");
  }
  if (!input.probe || !validRuntimeReceipts(evidence, input.probe.runtimeReceipts) || !validAttachmentReceipts(evidence, input.probe.attachmentReceipts) || input.probe.networks.length !== evidence.networks.length
    || !evidence.networks.every((network) => {
      const live = input.probe?.networks.find((candidate) => candidate.id === network.id);
      return live?.healthOk === true;
    })
    || !evidence.networks.every((network) => network.nodes.every((node) =>
      validNodeConfig(input.probe!.configs.get(node.configPath), node.sha256)))
    || !validBindings(evidence, input.probe.worldBindings)) {
    return correlation(evidence, record, "failed", "topology_mismatch");
  }
  return correlation(evidence, record, "ready", "organization_ready");
};

export const organizationReadinessFromProbeError = (
  evidence: OrganizationReadinessEvidence,
  record: ReconcileOrganizationReadinessInput["record"],
  error: unknown
): OrganizationReadiness => {
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : "";
  if (name === "TimeoutError" || /timeout|timed out/iu.test(message)) {
    return { ...correlation(evidence, record, "failed", "probe_timeout"), reason: boundedReadinessReason(message) };
  }
  if (name === "AbortError" || /cancel|abort/iu.test(message)) {
    return { ...correlation(evidence, record, "cancelled", "probe_cancelled"), reason: boundedReadinessReason(message) };
  }
  if (/\bHTTP 4\d{2}\b/iu.test(message)) {
    return { ...correlation(evidence, record, "failed", "topology_mismatch"), reason: boundedReadinessReason(message) };
  }
  return { ...correlation(evidence, record, "pending", "probe_unavailable"), reason: boundedReadinessReason(message) };
};

const boundedReadinessReason = (message: string): string => message
  .replace(/\s+/gu, " ")
  .replace(/(bearer|token|password|passwd|secret|authorization)[=: ]+(?:bearer[ ]+)?[^ ]+/giu, "$1=[redacted]")
  .replace(/https?:\/\/[^ ]+/giu, "[url redacted]")
  .slice(0, 512) || "probe unavailable";
