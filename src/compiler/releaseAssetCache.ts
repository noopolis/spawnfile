import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { resolveSpawnfileHome } from "../auth/paths.js";

/** Overrides the directory holding downloaded, digest-pinned release assets. */
export const RELEASE_ASSET_CACHE_DIR_ENV = "SPAWNFILE_RELEASE_CACHE_DIR";

export type ReleaseAssetDigest = `sha256:${string}`;

export const releaseAssetDigest = (bytes: Uint8Array): ReleaseAssetDigest =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

const resolveCacheDirectory = (): string => {
  const override = process.env[RELEASE_ASSET_CACHE_DIR_ENV]?.trim();
  return override
    ? path.resolve(override)
    : path.join(resolveSpawnfileHome(), "cache", "release-assets");
};

/** Entries are content addressed, so a new pin never collides with an old one. */
const entryPath = (digest: ReleaseAssetDigest): string =>
  path.join(resolveCacheDirectory(), digest.slice("sha256:".length));

/**
 * Returns the cached bytes only when they still hash to the pinned digest.
 * A missing, truncated, edited, oversized or unreadable entry is a miss.
 */
export const readCachedReleaseAsset = async (
  digest: ReleaseAssetDigest,
  maxBytes: number
): Promise<Buffer | undefined> => {
  try {
    const location = entryPath(digest);
    const info = await stat(location);
    if (!info.isFile() || info.size > maxBytes) return undefined;
    const bytes = await readFile(location);
    return releaseAssetDigest(bytes) === digest ? bytes : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Publishes verified bytes by atomic rename, replacing any bad entry. A cache
 * that cannot be written only costs the next compile a download, so it warns.
 */
export const storeCachedReleaseAsset = async (
  digest: ReleaseAssetDigest,
  bytes: Uint8Array
): Promise<void> => {
  const location = entryPath(digest);
  const temporary = `${location}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await mkdir(path.dirname(location), { mode: 0o700, recursive: true });
    await writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
    await rename(temporary, location);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    process.emitWarning(`Unable to cache release asset at ${location}: ${reason}`);
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
};
