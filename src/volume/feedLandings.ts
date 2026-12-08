// Recording history is host state, beside landed.json, and survives retirement of the physical trees.
import path from "node:path";

import { appendRetainedJsonl, entryAt, readRetainedJsonl, syncFileSync } from "../filesystem/index.js";

import { FEED_LANDING_VERSION, isFeedLanding, type FeedLanding } from "./feedLanding.js";
import { writeFeedLanded, type FeedLandedRecord } from "./feedRecord.js";
import type { FeedTarget } from "./feedTarget.js";

export { FEED_LANDING_VERSION, isFeedLanding, type FeedLanding } from "./feedLanding.js";

export const FEED_LANDINGS_FILE = "landings.jsonl";

/** Invalid lines are findings beside valid entries; an absent log is an empty history. */
export const readFeedLandings = (stateDir: string): { entries: FeedLanding[]; errors: string[] } =>
  readRetainedJsonl(path.join(stateDir, FEED_LANDINGS_FILE), isFeedLanding);

/** A transition's inclusive window cannot identify which tree a concurrent reader observed. */
export const feedLandingAt = (entries: readonly FeedLanding[], instant: string | Date): (FeedLanding & { ambiguous?: true }) | null => {
  const at = instant instanceof Date ? instant.getTime() : Date.parse(instant);
  const transition = entryAt(entries.filter((entry) => at <= Date.parse(entry.landed_at)), instant, (entry) => entry.switching_at);
  return transition ? { ...transition, ambiguous: true } : entryAt(entries, instant, (entry) => entry.landed_at);
};

type LandingTarget = Pick<FeedTarget, "stateDir" | "record"> & Partial<Pick<FeedTarget, "source">>;

const landingFromRecord = (target: LandingTarget, record: FeedLandedRecord): FeedLanding => {
  if (record.recording) return record.recording.landing;
  if (!target.source) throw new Error("Landed record has no recoverable recording provenance");
  const identity = record.identity, provenance = identity.source;
  const source: FeedLanding["source"] = target.source.kind === "git"
    ? { kind: "git", repo: target.source.repo }
    : { directory: target.source.directory, kind: "directory" };
  if (provenance.prepared) source.prepared = provenance.prepared;
  return {
    version: FEED_LANDING_VERSION, resource: identity.resource, volume: identity.volume,
    revision: identity.revision, tree: identity.tree, source, switching_at: identity.landed_at, landed_at: identity.landed_at,
    ...(provenance.kind === "git" ? { commit: provenance.commit, ref: provenance.ref, ...(provenance.paths ? { paths: provenance.paths } : {}) } : {}),
    ...(record.period ? { period: record.period } : {})
  };
};

/** Call only after writing the corresponding landed.json; the existing feed lock serializes writers. */
export const appendFeedLanding = (target: LandingTarget, record: FeedLandedRecord, now: Date): void => {
  const keepMs = record.recording?.keep_ms ?? target.record?.keepMs;
  if (keepMs === undefined) return;
  const entry = landingFromRecord(target, record);
  appendRetainedJsonl(path.join(target.stateDir, FEED_LANDINGS_FILE), entry, {
    isEntry: isFeedLanding, keepMs, now, timeOf: (landing) => landing.landed_at
  });
};

/** A verified clean host record seeds opt-in history or repairs a previously failed append. */
export const ensureFeedLanding = (target: LandingTarget, record: FeedLandedRecord, now: Date): void => {
  if (!target.record && !record.recording) return;
  const expected = JSON.stringify(landingFromRecord(target, record));
  const history = readFeedLandings(target.stateDir);
  if (history.errors.length) throw new Error(`Cannot reconcile feed history: ${history.errors.join("; ")}`);
  if (JSON.stringify(history.entries.at(-1)) === expected) {
    syncFileSync(path.join(target.stateDir, FEED_LANDINGS_FILE));
    return;
  }
  // Also covers recovery after a previous host-record directory fsync failed.
  syncFileSync(path.join(target.stateDir, "landed.json"));
  appendFeedLanding(target, record, now);
};

/** Reconcile the authoritative predecessor before ANY replacement, even a revision advance. */
export const publishFeedLanded = (target: FeedTarget, record: FeedLandedRecord, now: Date, previous: FeedLandedRecord | null, switchingAt?: string): FeedLandedRecord => {
  if (previous) ensureFeedLanding(target, previous, now);
  const { recording: _previousRecording, ...next } = record;
  const landing = target.record ? landingFromRecord(target, next) : undefined;
  if (landing) landing.switching_at = switchingAt
    ?? (previous?.identity.landed_at === next.identity.landed_at ? previous.recording?.landing.switching_at : undefined)
    ?? landing.landed_at;
  const published = writeFeedLanded(target.stateDir, target.record ? {
    ...next, recording: { keep_ms: target.record.keepMs, landing: landing! }
  } : next);
  if (target.record) ensureFeedLanding(target, published, now);
  return published;
};
