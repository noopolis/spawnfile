import path from "node:path";
import { readdir } from "node:fs/promises";
import { ensureDirectory, readUtf8File } from "../filesystem/index.js";
import { acquirePidLock } from "./pidLock.js";
import {
  assertDeploymentLifecycleCorrelation,
  createDeploymentLifecycleCorrelation
} from "./deploymentLifecycleCorrelation.js";
import { publishDeploymentRecord } from "./recordPublication.js";
import { SpawnfileError } from "../shared/index.js";
import { resolveDeploymentRecordPath, resolveDeploymentRecordsDirectory } from "./names.js";
import { type DeploymentRecord, parseDeploymentRecord } from "./recordSchema.js";

export {
  deploymentRecordSchema,
  parseDeploymentRecord,
  type DeploymentRecordSource,
  type DeploymentRecord
} from "./recordSchema.js";

export const readDeploymentRecord = async (recordPath: string): Promise<DeploymentRecord> => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readUtf8File(recordPath));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new SpawnfileError(
      "validation_error",
      `Unable to read deployment record ${recordPath}: ${reason}`
    );
  }

  return parseDeploymentRecord(parsed, recordPath);
};

export const readDeploymentRecordFromOutput = async (
  outputDirectory: string,
  deploymentName: string
): Promise<DeploymentRecord> =>
  readDeploymentRecord(resolveDeploymentRecordPath(outputDirectory, deploymentName));

export const listDeploymentRecords = async (
  outputDirectory: string
): Promise<Array<{ path: string; record: DeploymentRecord }>> => {
  const recordsDirectory = resolveDeploymentRecordsDirectory(outputDirectory);
  let entries: string[];
  try {
    entries = await readdir(recordsDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new SpawnfileError(
      "validation_error",
      `Unable to read deployment records directory ${recordsDirectory}: ${reason}`
    );
  }

  const records = await Promise.all(
    entries
      .filter((entry) => entry.endsWith(".json"))
      .sort()
      .map(async (entry) => {
        const recordPath = path.join(recordsDirectory, entry);
        return {
          path: recordPath,
          record: await readDeploymentRecord(recordPath)
        };
      })
  );

  return records.sort((left, right) => left.record.name.localeCompare(right.record.name));
};

export const writeDeploymentRecord = async (
  outputDirectory: string,
  record: DeploymentRecord,
  previous?: DeploymentRecord | null
): Promise<string> => {
  const parsed = parseDeploymentRecord(record);
  const recordPath = resolveDeploymentRecordPath(outputDirectory, parsed.name);
  await ensureDirectory(path.dirname(recordPath));
  await publishDeploymentRecord(recordPath, parsed, undefined, previous);
  return recordPath;
};

/** A project run and its export share a lifecycle lock while they publish.
 * Ordinary record storage retains its existing write and rename sequence. */
export const publishProjectDeploymentRecord = async (
  outputDirectory: string,
  record: DeploymentRecord,
  previous?: DeploymentRecord | null,
  publishExportFiles?: () => Promise<void>
): Promise<string> => {
  if (!record.run_id && !previous?.run_id && !publishExportFiles) {
    return writeDeploymentRecord(outputDirectory, record, previous);
  }
  const parsed = parseDeploymentRecord(record);
  const recordPath = resolveDeploymentRecordPath(outputDirectory, parsed.name);
  await ensureDirectory(path.dirname(recordPath));
  const release = await acquirePidLock(`${recordPath}.lock`);
  try {
    if (publishExportFiles) {
      const current = await readDeploymentRecord(recordPath);
      assertDeploymentLifecycleCorrelation(current, createDeploymentLifecycleCorrelation(parsed));
      await publishExportFiles();
    }
    await publishDeploymentRecord(recordPath, parsed, undefined, previous);
    return recordPath;
  } finally {
    await release();
  }
};
