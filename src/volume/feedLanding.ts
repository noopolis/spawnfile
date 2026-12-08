// The landing record shape and the revision grammar it shares with the host record.
import type { FeedPreparedProvenance } from "./feedSource.js";

const REVISION = /^[0-9a-f]{64}$/u;
/** A physical tree name: the revision, or the revision plus a generation for a re-land beside a drifted copy. */
const TREE_NAME = /^[0-9a-f]{64}(?:\.[1-9][0-9]*)?$/u;

export const isFeedRevision = (value: unknown): value is string => typeof value === "string" && REVISION.test(value);
export const isFeedTreeName = (value: unknown): value is string => typeof value === "string" && TREE_NAME.test(value);

export const FEED_LANDING_VERSION = "spawnfile.volume-feed-landing.v1";

export interface FeedLanding {
  version: typeof FEED_LANDING_VERSION;
  resource: string;
  volume: string;
  revision: string;
  tree: string;
  source: ({ kind: "git"; repo: string } | { kind: "directory"; directory: string }) & { prepared?: FeedPreparedProvenance };
  commit?: string;
  ref?: string;
  paths?: string[];
  switching_at: string;
  landed_at: string;
  period?: string;
}

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const stringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every(text);

const prepared = (value: unknown): boolean => {
  if (value === undefined) return true;
  if (!object(value) || !isFeedRevision(value.source_revision) || !Array.isArray(value.include)) return false;
  if (!value.include.every((entry: unknown) => object(entry) && isFeedRevision(entry.digest) && text(entry.to))) return false;
  const recipe = value.prepare;
  return recipe === null || (object(recipe) && stringArray(recipe.command)
    && (recipe.image === null || text(recipe.image)) && (recipe.network === null || typeof recipe.network === "boolean")
    && (recipe.platform === null || text(recipe.platform)));
};

export const isFeedLanding = (value: unknown): value is FeedLanding => {
  if (!object(value) || value.version !== FEED_LANDING_VERSION || !text(value.resource) || !text(value.volume)) return false;
  if (!isFeedRevision(value.revision) || !text(value.tree) || value.tree !== `trees/${value.tree.slice(6)}`
    || !isFeedTreeName(value.tree.slice(6)) || value.tree.slice(6, 70) !== value.revision) return false;
  if (!text(value.landed_at) || !Number.isFinite(Date.parse(value.landed_at))) return false;
  if (!text(value.switching_at) || !Number.isFinite(Date.parse(value.switching_at))
    || Date.parse(value.switching_at) > Date.parse(value.landed_at)) return false;
  if (value.period !== undefined && (typeof value.period !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value.period))) return false;
  if (!object(value.source) || !prepared(value.source.prepared)) return false;
  if (value.source.kind === "directory") {
    return text(value.source.directory) && value.commit === undefined && value.ref === undefined && value.paths === undefined;
  }
  return value.source.kind === "git" && text(value.source.repo) && text(value.commit) && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u.test(value.commit)
    && text(value.ref) && (value.paths === undefined || stringArray(value.paths));
};
