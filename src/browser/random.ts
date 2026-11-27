/** xmur3 string hash: a well-mixed 32-bit seed from arbitrary text. */
const hashText = (text: string): number => {
  let hash = 1779033703 ^ text.length;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 3432918353);
    hash = (hash << 13) | (hash >>> 19);
  }
  hash = Math.imul(hash ^ (hash >>> 16), 2246822507);
  hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
  return (hash ^ (hash >>> 16)) >>> 0;
};

/** One mulberry32 output for a 32-bit state, as a number in [0, 1). */
const mulberry32 = (state: number): number => {
  let value = (state + 0x6d2b79f5) | 0;
  value = Math.imul(value ^ (value >>> 15), value | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
};

/**
 * A stable draw in [0, 1) that depends only on the seed and the decision id.
 * It uses no shared stream, so adding, removing or reordering other decisions
 * never changes this decision's outcome.
 */
export const decisionDraw = (seed: string, decisionId: string): number =>
  mulberry32(hashText(`${seed.length}:${seed}\u0000${decisionId}`));

/** Picks an index by weight for a draw in [0, 1). Zero-weight entries are never picked. */
export const pickWeightedIndex = (weights: readonly number[], draw: number): number => {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let threshold = draw * total;
  let lastPositive = -1;
  for (let index = 0; index < weights.length; index += 1) {
    if (weights[index] <= 0) continue;
    lastPositive = index;
    if (threshold < weights[index]) return index;
    threshold -= weights[index];
  }
  // Floating-point slack on the final bucket.
  return lastPositive;
};
