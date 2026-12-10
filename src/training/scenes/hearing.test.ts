import { describe, expect, it } from 'vitest';

import { bandFor, distance, maskWords, quietAt } from './hearing.js';
import { parseSceneFile } from './language.js';

const scene = parseSceneFile(`
scene: tiny
setting: { city: Berlin, area: Mitte, place: a bar }
premise: A bar.
clock: { start: "2025-01-01 21:00" }
director: { model: opus }
judge: { model: opus }
places:
  bar: { near: [terrace], quiet: 0.5 }
  terrace: { space: open }
  cellar: {}
cast:
  a: { model: sonnet, persona: First., start: bar }
schedule:
  - { at: "21:00", wake: [a] }
`);

describe('hearing', () => {
  it('measures spots in a room and an open boundary next door, and nothing past a closed one', () => {
    expect(distance(scene, 'bar', 'bar', true)).toBe(1);
    expect(distance(scene, 'bar', 'bar', false)).toBe(4);
    expect(distance(scene, 'terrace', 'bar', false)).toBe(12);
    expect(distance(scene, 'bar', 'cellar', false)).toBeUndefined();
  });

  it('takes quiet from the place and lowers it per other voice, never below 0.3', () => {
    expect(quietAt(scene, 'bar', 0)).toBe(0.5);
    expect(quietAt(scene, 'terrace', 0)).toBe(0.7);
    expect(quietAt(scene, 'cellar', 2)).toBeCloseTo(0.81);
    expect(quietAt(scene, 'bar', 20)).toBe(0.3);
  });

  it('bands distance over reach: clear, partial, gist, nothing', () => {
    expect([bandFor(5, 10), bandFor(10, 10), bandFor(20, 10), bandFor(21, 10)]).toEqual(['clear', 'partial', 'gist', undefined]);
  });

  it('masks a partial line the same way every time, keeping fewer words further out', () => {
    const line = 'one two three four five six seven eight nine ten eleven twelve';
    expect(maskWords(line, 0.5, 's')).toBe(line);
    expect(maskWords(line, 1, 's')).toBe(maskWords(line, 1, 's'));
    const kept = (ratio: number): number => maskWords(line, ratio, 's').split(' ').filter(word => word !== '...').length;
    expect(kept(1)).toBeLessThan(12);
    expect(kept(1)).toBeGreaterThan(0);
  });
});
