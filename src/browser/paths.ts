import { SpawnfileError } from "../shared/errors.js";

const fail = (message: string): never => {
  throw new SpawnfileError("validation_error", message);
};

const assertPortable = (value: string, label: string): void => {
  if (value.includes("\\")) fail(`Paths must use forward slashes: ${label}`);
  if (value.startsWith("/") || /^[A-Za-z]:\//u.test(value)) fail(`Absolute paths are not allowed: ${label}`);
  if (value.includes("\u0000")) fail(`Paths must not contain NUL: ${label}`);
};

/** Normalizes one exported file key to a root-relative path. Keys may not climb with `..`. */
export const normalizeFileKey = (key: string): string => {
  assertPortable(key, key);
  const segments = key.split("/").filter((segment) => segment !== "" && segment !== ".");
  if (segments.length === 0) fail(`Exported file path is empty: ${JSON.stringify(key)}`);
  if (segments.includes("..")) fail(`Exported file path leaves the export tree: ${key}`);
  return segments.join("/");
};

/** Directory of a root-relative file path; the root directory is the empty string. */
export const directoryOf = (filePath: string): string => {
  const index = filePath.lastIndexOf("/");
  return index === -1 ? "" : filePath.slice(0, index);
};

/**
 * Resolves a manifest-relative `ref` against its declaring directory.
 * `..` is allowed while the result stays inside the exported tree.
 */
export const resolveRef = (fromDirectory: string, ref: string, owner: string): string => {
  if (ref.length === 0) fail(`${owner} declares an empty ref`);
  assertPortable(ref, `${ref} (${owner})`);
  const stack = fromDirectory === "" ? [] : fromDirectory.split("/");
  for (const segment of ref.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment !== "..") {
      stack.push(segment);
      continue;
    }
    if (stack.length === 0) fail(`${owner} ref ${ref} points outside the exported tree`);
    stack.pop();
  }
  return stack.join("/");
};

export const manifestPathIn = (directory: string): string =>
  directory === "" ? "Spawnfile" : `${directory}/Spawnfile`;

/** Byte-order comparison, so sorted output never depends on the browser locale. */
export const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;
