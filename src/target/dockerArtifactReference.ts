import { Buffer } from "node:buffer";

import type { OpaqueTargetHandle } from "./contracts.js";

/** Image-reference grammar and artifact shapes shared by the Docker artifact provider and its inspection seam. */
export const DOCKER_ARTIFACT_INSPECTION_FORMAT = "[{\"RepoDigests\":{{json .RepoDigests}}}]";
const MAX_REPOSITORY_BYTES = 255;
const MAX_REFERENCE_BYTES = MAX_REPOSITORY_BYTES + 72;
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
const PORT_PATTERN = /^[1-9][0-9]{0,4}$/u;
const NAME_COMPONENT_PATTERN = /^[a-z0-9]+(?:(?:[._]|__|[-]+)[a-z0-9]+)*$/u;
const DOMAIN_COMPONENT_PATTERN = /^(?:[a-z0-9]|[a-z0-9][a-z0-9-]{0,61}[a-z0-9])$/u;

export interface DockerArtifactExecutor {
  (file: string, args: string[], options: { signal?: AbortSignal; timeout: number }): Promise<{ stderr: string; stdout: string }>;
}

export interface DockerArtifactSpec {
  readonly imageDigest: string;
  readonly imageReference: string;
  readonly inspectionFormat: typeof DOCKER_ARTIFACT_INSPECTION_FORMAT;
  readonly labels: Readonly<Record<string, string>>;
  readonly resultHandle: OpaqueTargetHandle;
}

export interface DockerConfigArtifactSpec {
  readonly configId: string;
  readonly imageDigest: string;
  readonly imageReference: string;
  readonly labels: Readonly<Record<string, string>>;
  readonly resultHandle: OpaqueTargetHandle;
}

const bytes = (value: string): number => Buffer.byteLength(value, "utf8");
const exactMatch = (pattern: RegExp, value: string): boolean => pattern.exec(value)?.[0] === value;

export const isDigest = (value: unknown): value is string => typeof value === "string" && exactMatch(DIGEST_PATTERN, value);
const isRegistry = (value: string): boolean => {
  const colon = value.lastIndexOf(":");
  const host = colon < 0 ? value : value.slice(0, colon);
  const port = colon < 0 ? null : value.slice(colon + 1);
  if (host.length < 1 || host.length > 253 || host.includes(":")) return false;
  if (port !== null && (!exactMatch(PORT_PATTERN, port) || Number(port) > 65_535)) return false;
  return host.split(".").every((part) => exactMatch(DOMAIN_COMPONENT_PATTERN, part));
};
const isRepository = (value: string): boolean => {
  const parts = value.split("/");
  if (parts.some((part) => part.length === 0)) return false;
  if (parts.length > 1 && (parts[0] === "localhost" || parts[0]!.includes(".") || parts[0]!.includes(":"))) {
    if (!isRegistry(parts.shift()!)) return false;
  }
  return parts.length > 0 && parts.every((part) => exactMatch(NAME_COMPONENT_PATTERN, part));
};

export const isImmutableDockerImageReference = (value: unknown): value is string => {
  if (typeof value !== "string" || bytes(value) > MAX_REFERENCE_BYTES || value !== value.toLowerCase()) return false;
  const separator = value.indexOf("@");
  if (separator < 1 || separator !== value.lastIndexOf("@")) return false;
  const repository = value.slice(0, separator);
  return bytes(repository) <= MAX_REPOSITORY_BYTES && isRepository(repository) && isDigest(value.slice(separator + 1));
};
