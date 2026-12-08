import { readFile } from "node:fs/promises";

import { parse as parseYaml } from "yaml";
import { z } from "zod";

import { SpawnfileError } from "../shared/index.js";
import type { RuntimeRegistryEntry, RuntimeRegistryInstall } from "./registryTypes.js";

/** A `runtimes.yaml` entry; the registry adds each bundled adapter's training declaration. */
export type RuntimeCatalogEntry = Omit<RuntimeRegistryEntry, "training">;

const runtimeInstallSchema = z.discriminatedUnion("kind", [
  z
    .object({
      capability_receipt: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),
      capability_receipts: z
        .object({
          amd64: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),
          arm64: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional()
        })
        .strict()
        .refine((receipts) => Object.keys(receipts).length > 0, "capability_receipts must pin at least one architecture")
        .optional(),
      contract_manifest_sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),
      digest: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),
      image: z.string().min(1),
      kind: z.literal("container_image"),
      tag: z.string().min(1)
    })
    .strict()
    .refine(
      (install) => !(install.capability_receipt && install.capability_receipts),
      "capability_receipt and capability_receipts are mutually exclusive"
    ),
  z
    .object({
      kind: z.literal("npm"),
      package: z.string().min(1),
      version: z.string().min(1)
    })
    .strict(),
  z
    .object({
      assets: z.record(z.string(), z.string().min(1)),
      binary: z.string().min(1),
      kind: z.literal("github_release_archive"),
      repository: z.string().min(1),
      tag: z.string().min(1)
    })
    .strict(),
  z
    .object({
      kind: z.literal("source_repo")
    })
    .strict()
]);

const runtimeRegistrySchema = z
  .object({
    runtimes: z.record(
      z.string(),
      z
        .object({
          default_branch: z.string().min(1),
          install: runtimeInstallSchema.optional(),
          ref: z.string().min(1),
          remote: z.string().min(1),
          status: z.enum(["active", "deprecated", "exploratory"])
        })
        .strict()
    )
  })
  .strict();

const runtimeRegistryUrl = new URL("../../runtimes.yaml", import.meta.url);

let catalogPromise: Promise<RuntimeCatalogEntry[]> | undefined;

/** Parses `runtimes.yaml`: each runtime's pin and status, with no adapter loaded. */
export const parseRuntimeCatalog = (source: string): RuntimeCatalogEntry[] => {
  try {
    const parsed = runtimeRegistrySchema.parse(parseYaml(source));

    return Object.entries(parsed.runtimes)
      .map(([name, entry]) => ({
        defaultBranch: entry.default_branch,
        install: entry.install?.kind === "container_image"
          ? {
              ...(entry.install.capability_receipt
                ? { capabilityReceipt: entry.install.capability_receipt }
                : {}),
              ...(entry.install.capability_receipts
                ? { capabilityReceipts: { ...entry.install.capability_receipts } }
                : {}),
              ...(entry.install.contract_manifest_sha256
                ? { contractManifestSha256: entry.install.contract_manifest_sha256 }
                : {}),
              ...(entry.install.digest ? { digest: entry.install.digest } : {}),
              image: entry.install.image,
              kind: entry.install.kind,
              tag: entry.install.tag
            }
          : entry.install,
        name,
        ref: entry.ref,
        remote: entry.remote,
        status: entry.status
      }))
      .sort((left, right) => left.name.localeCompare(right.name));
  } catch (error) {
    if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      throw new SpawnfileError(
        "runtime_error",
        `Invalid runtime registry: ${issue.message}`
      );
    }

    throw error;
  }
};

const readRuntimeCatalogFile = async (): Promise<RuntimeCatalogEntry[]> => {
  try {
    const source = await readFile(runtimeRegistryUrl, "utf8");
    return parseRuntimeCatalog(source);
  } catch (error) {
    if (error instanceof SpawnfileError) {
      throw error;
    }

    throw new SpawnfileError(
      "runtime_error",
      `Unable to read runtime registry at ${runtimeRegistryUrl.pathname}`
    );
  }
};

/** The checked-in runtime catalog, read once per process. */
export const readRuntimeCatalog = (): Promise<RuntimeCatalogEntry[]> => catalogPromise ??= readRuntimeCatalogFile();

/** A runtime's pinned install record, for an adapter that must check its own pin without loading the registry. */
export const readRuntimeInstall = async (name: string): Promise<RuntimeRegistryInstall | undefined> =>
  (await readRuntimeCatalog()).find((entry) => entry.name === name)?.install;
