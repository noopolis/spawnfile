import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TrustedMoltnetReleaseAuthority } from "./moltnetReleaseAuthority.js";
import {
  downloadTrustedMoltnetReleaseAsset,
  trustedMoltnetReleaseDownloadUrl
} from "./moltnetReleaseDownload.js";

const authorityFor = (bytes: Uint8Array): TrustedMoltnetReleaseAuthority => ({
  assets: [
    {
      architecture: "amd64",
      asset: "moltnet_linux_amd64.tar.gz",
      asset_sha256: `sha256:${createHash("sha256").update(bytes).digest("hex")}`
    },
    {
      architecture: "arm64",
      asset: "moltnet_linux_arm64.tar.gz",
      asset_sha256: `sha256:${"a".repeat(64)}`
    }
  ],
  capabilities: ["pi-bridge"],
  release_version: "v0.1.14",
  source_revision: "7baeb284ba0b1b5e454476141a557d68b5a4af0d",
  version: "spawnfile.moltnet-release-authority.v1"
});

let cacheDirectory: string;

beforeEach(async () => {
  cacheDirectory = await mkdtemp(path.join(os.tmpdir(), "spawnfile-release-cache-test-"));
  vi.stubEnv("SPAWNFILE_RELEASE_CACHE_DIR", cacheDirectory);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(cacheDirectory, { force: true, recursive: true });
});

const releaseBytes = new TextEncoder().encode("trusted release bytes");
const entryName = createHash("sha256").update(releaseBytes).digest("hex");
const serveRelease = () => vi.fn(async () => new Response(releaseBytes, { status: 200 }));
const downloadBytes = async (fetchRelease: () => Promise<Response>): Promise<Buffer> => {
  const downloaded = await downloadTrustedMoltnetReleaseAsset(
    authorityFor(releaseBytes), "amd64", { fetchRelease }
  );
  try {
    return await readFile(downloaded.assetPath);
  } finally {
    await downloaded.cleanup();
  }
};

describe("pinned release asset cache", () => {
  it("fetches once and serves later reads from disk", async () => {
    const fetchRelease = serveRelease();
    await downloadBytes(fetchRelease);
    await expect(downloadBytes(fetchRelease)).resolves.toEqual(Buffer.from(releaseBytes));
    expect(fetchRelease).toHaveBeenCalledOnce();
    await expect(readdir(cacheDirectory)).resolves.toEqual([entryName]);
  });

  it.each([
    ["edited", "tampered release bytes"],
    ["partial", "trusted rel"],
    ["empty", ""]
  ])("replaces a cache entry that is %s", async (_label, contents) => {
    await writeFile(path.join(cacheDirectory, entryName), contents);
    const fetchRelease = serveRelease();
    await expect(downloadBytes(fetchRelease)).resolves.toEqual(Buffer.from(releaseBytes));
    expect(fetchRelease).toHaveBeenCalledOnce();
    await expect(readFile(path.join(cacheDirectory, entryName))).resolves
      .toEqual(Buffer.from(releaseBytes));
  });

  it("fails closed on a digest mismatch and caches nothing", async () => {
    const drifted = async () => new Response("different", { status: 200 });
    await expect(downloadBytes(drifted)).rejects.toThrow(/digest does not match/u);
    await expect(readdir(cacheDirectory)).resolves.toEqual([]);

    await writeFile(path.join(cacheDirectory, entryName), "different");
    await expect(downloadBytes(drifted)).rejects.toThrow(/digest does not match/u);
  });

  it("still compiles, with a warning, when the cache cannot be written", async () => {
    await mkdir(path.join(cacheDirectory, entryName, "occupied"), { recursive: true });
    const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
    await expect(downloadBytes(serveRelease())).resolves.toEqual(Buffer.from(releaseBytes));
    expect(warning).toHaveBeenCalledWith(expect.stringMatching(/Unable to cache release asset/u));
    await expect(readdir(cacheDirectory)).resolves.toEqual([entryName]);
  });

  it("defaults to the Spawnfile home cache", async () => {
    vi.stubEnv("SPAWNFILE_RELEASE_CACHE_DIR", "");
    vi.stubEnv("SPAWNFILE_HOME", cacheDirectory);
    await downloadBytes(serveRelease());
    await expect(readdir(path.join(cacheDirectory, "cache", "release-assets")))
      .resolves.toEqual([entryName]);
  });
});

describe("trusted Moltnet release download", () => {
  it("derives only the pinned GitHub release URL", () => {
    const bytes = new TextEncoder().encode("release");
    expect(trustedMoltnetReleaseDownloadUrl(authorityFor(bytes), "amd64")).toBe(
      "https://github.com/noopolis/moltnet/releases/download/v0.1.14/moltnet_linux_amd64.tar.gz"
    );
  });

  it("writes exact digest-verified bytes and removes its temporary directory", async () => {
    const bytes = new TextEncoder().encode("trusted release bytes");
    const fetchRelease = vi.fn(async () => new Response(bytes, {
      headers: { "content-length": String(bytes.byteLength) },
      status: 200
    }));
    const downloaded = await downloadTrustedMoltnetReleaseAsset(
      authorityFor(bytes),
      "amd64",
      { fetchRelease }
    );
    await expect(readFile(downloaded.assetPath)).resolves.toEqual(Buffer.from(bytes));
    expect(fetchRelease).toHaveBeenCalledWith(
      "https://github.com/noopolis/moltnet/releases/download/v0.1.14/moltnet_linux_amd64.tar.gz",
      expect.objectContaining({ redirect: "follow", signal: expect.any(AbortSignal) })
    );
    await downloaded.cleanup();
    await expect(readFile(downloaded.assetPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects HTTP failures, oversized responses, and digest drift", async () => {
    const bytes = new TextEncoder().encode("trusted release bytes");
    const authority = authorityFor(bytes);
    await expect(downloadTrustedMoltnetReleaseAsset(authority, "amd64", {
      fetchRelease: async () => new Response("missing", { status: 404, statusText: "Not Found" })
    })).rejects.toThrow(/HTTP 404 Not Found/u);
    await expect(downloadTrustedMoltnetReleaseAsset(authority, "amd64", {
      fetchRelease: async () => new Response("large", {
        headers: { "content-length": String(64 * 1024 * 1024 + 1) },
        status: 200
      })
    })).rejects.toThrow(/invalid content length/u);
    await expect(downloadTrustedMoltnetReleaseAsset(authority, "amd64", {
      fetchRelease: async () => new Response("different", { status: 200 })
    })).rejects.toThrow(/digest does not match/u);
  });
});
