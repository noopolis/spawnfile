import { describe, expect, it } from "vitest";

import { decisionDraw, pickWeightedIndex } from "./random.js";

describe("browser randomness", () => {
  it("is stable for a seed and decision id", () => {
    expect(decisionDraw("seed-a", "d1")).toBe(decisionDraw("seed-a", "d1"));
    // Pinned: a change here would silently change every authored weighted run.
    expect(decisionDraw("seed-a", "d1")).toBe(0.7999323036056012);
  });

  it("separates seeds, ids and the seed/id boundary", () => {
    const draws = new Set([
      decisionDraw("seed-a", "d1"), decisionDraw("seed-b", "d1"), decisionDraw("seed-a", "d2"),
      decisionDraw("ab", "c"), decisionDraw("a", "bc")
    ]);
    expect(draws.size).toBe(5);
  });

  it("is roughly uniform in [0, 1)", () => {
    const draws = Array.from({ length: 4000 }, (_, index) => decisionDraw("uniform", `d${index}`));
    expect(draws.every((draw) => draw >= 0 && draw < 1)).toBe(true);
    const mean = draws.reduce((sum, draw) => sum + draw, 0) / draws.length;
    expect(mean).toBeGreaterThan(0.47);
    expect(mean).toBeLessThan(0.53);
  });

  it("picks by weight and never picks a zero weight", () => {
    expect(pickWeightedIndex([1, 3], 0)).toBe(0);
    expect(pickWeightedIndex([1, 3], 0.24)).toBe(0);
    expect(pickWeightedIndex([1, 3], 0.25)).toBe(1);
    expect(pickWeightedIndex([0, 2, 0, 2], 0.1)).toBe(1);
    expect(pickWeightedIndex([0, 2, 0, 2], 0.9)).toBe(3);
    expect(pickWeightedIndex([1, 1, 0], 1)).toBe(1);
  });
});
