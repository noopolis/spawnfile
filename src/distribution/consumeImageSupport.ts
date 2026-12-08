import { readHomeDeploymentRecord } from "../deployment/homeStore.js";
import { resolveDockerDeploymentTarget, verifyDockerDeploymentTarget } from "../target/dockerTarget.js";
import { type DockerDeploymentTarget } from "../target/dockerTargetTypes.js";
import type { ConsumeImageUpOptions } from "./consumeImageTypes.js";
import { randomBytes } from "node:crypto";

import { normalizeProjectLabelSlug } from "./projectName.js";
import type { ParsedImageReference } from "./imageRef.js";
import type { DistributionReport, DistributionPersistentMount } from "./types.js";
import { createExclusiveReattachVolumeName } from "../shared/index.js";

import { selectRuntimeGeneratedSecrets } from "../runtime/hostSelection.js";

/** Derives a kebab-case deployment name from the image repository component. */
export const deriveDeploymentName = (ref: ParsedImageReference): string => {
  const base = ref.name.split("/").pop() ?? ref.name;
  const normalized = base
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized || "deployment";
};

/** Per-deployment volume name so two deployments never share a store. */
export const deriveVolumeName = (deploymentName: string, mountId: string): string => {
  const safeMount = mountId.replace(/[^A-Za-z0-9_.-]+/g, "-");
  return `spawnfile_${deploymentName}_${safeMount}`;
};

/**
 * An author-declared name wins over any derivation, in image mode exactly as
 * in project mode. Without this, an operator who pre-created
 * `clank-newsroom-store` and deployed the published image silently got
 * `spawnfile-exclusive-<id>-<hash>` — a brand-new empty volume — while the
 * spec promised the declared name verbatim.
 *
 * Only a DECLARED name travels in the report; an undeclared mount is still
 * named per deployment so two deployments of one image never share state.
 */
export const derivePersistentMountVolumeName = (
  deploymentName: string,
  mount: DistributionPersistentMount
): string => mount.declared_volume_name?.trim()
  || (mount.lifecycle === "exclusive-reattach"
    ? createExclusiveReattachVolumeName(deploymentName, mount.id)
    : deriveVolumeName(deploymentName, mount.id));

export interface ResolveImageEnvironmentInput {
  authValues: Record<string, string>;
  envFileEnv?: Record<string, string>;
  report: DistributionReport;
}

/**
 * Builds the container environment for a sourceless deployment: auth-profile
 * and env-file values, process-env overrides for declared secrets, and
 * generated runtime tokens that the user must never supply.
 */
export const resolveImageEnvironment = (
  input: ResolveImageEnvironmentInput
): Record<string, string> => {
  const env: Record<string, string> = {
    ...input.authValues,
    ...(input.envFileEnv ?? {})
  };

  const declaredSecrets = new Set<string>();
  for (const category of ["model", "project", "runtime", "surface"] as const) {
    for (const entry of input.report.secrets[category]) {
      declaredSecrets.add(entry.name);
    }
  }

  for (const name of new Set([...Object.keys(env), ...declaredSecrets])) {
    const processValue = process.env[name];
    if (typeof processValue === "string" && processValue.length > 0) {
      env[name] = processValue;
    }
  }

  const generated = selectRuntimeGeneratedSecrets(input.report.runtime_instances.map((instance) => instance.runtime));
  for (const category of ["runtime"] as const) {
    for (const entry of input.report.secrets[category]) {
      if (!entry.generated) {
        continue;
      }
      const hasValue = typeof env[entry.name] === "string" && env[entry.name]!.length > 0;
      const policy = generated.get(entry.name);
      if (!hasValue && policy?.generateForImage) {
        env[entry.name] = randomBytes(policy.bytes).toString(policy.encoding);
      }
    }
  }

  for (const [name, value] of Object.entries(env)) {
    if (value.includes("\n")) {
      delete env[name];
    }
  }

  return env;
};

export const renderEnvFileContent = (env: Record<string, string>): string =>
  Object.entries(env)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, value]) => `${name}=${value}`)
    .join("\n") + "\n";

export const readPreviousSource = async (
  deploymentName: string
): Promise<{ digest: string | null; ref: string } | null> => {
  try {
    const existing = await readHomeDeploymentRecord(deploymentName);
    if (existing.source.kind !== "image") {
      return null;
    }
    return { digest: existing.source.digest, ref: existing.source.ref };
  } catch {
    return null;
  }
};

export const resolveExistingOrNewTarget = async (
  deploymentName: string,
  alreadyExists: boolean,
  options: ConsumeImageUpOptions
): Promise<DockerDeploymentTarget> => {
  if (alreadyExists && !options.dockerContext && !options.dockerHost) {
    const existing = await readHomeDeploymentRecord(deploymentName);
    await verifyDockerDeploymentTarget(existing.target, { dockerCommand: options.dockerCommand });
    return existing.target;
  }
  return resolveDockerDeploymentTarget({
    context: options.dockerContext ?? null,
    dockerCommand: options.dockerCommand,
    dockerHost: options.dockerHost ?? null
  });
};
