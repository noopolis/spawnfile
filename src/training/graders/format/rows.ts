import type { Grader } from './schema.js';

export { rowsSchema } from './schema.js';

/** Shared by unit construction and identity, including sentence-only reads. */
export function sentenceCitationPolicy(grader: Grader) {
  const patterns = Object.values(grader.context).flatMap(({ rows }) =>
    rows?.leading_citations === 'previous' ? [rows.cite] : []);
  return { version: 'leading-citations.previous.v1', patterns };
}
