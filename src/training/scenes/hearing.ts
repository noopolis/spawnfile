import type { SceneFile } from './language.js';

/**
 * The hearing rule of the Noopolis tools design, section 3: a listener's band is
 * worked out once, when the words are spoken, from distance over reach.
 * Scene rooms have no inner geometry, so they use spots: someone addressed
 * stands at the same spot (1 m), everyone else in the place at another spot
 * (4 m), and a place joined by an open boundary (`near`) adds 8 m.
 */
export type Band = 'clear' | 'partial' | 'gist';
export type Volume = 'whisper' | 'normal' | 'shout';

export const VOICE_METRES: Readonly<Record<Volume, number>> = Object.freeze({ whisper: 2, normal: 10, shout: 30 });
const SPACE_QUIET = Object.freeze({ room: 1, open: 0.7, vehicle: 0.8 });
const SAME_SPOT = 1;
const OTHER_SPOT = 4;
const OPEN_BOUNDARY = 8;

/** How quiet a place is for a listener: the bundle's base, x0.9 per other recent voice, never below 0.3. */
export const quietAt = (scene: SceneFile, place: string, otherVoices: number): number => {
  const spot = scene.places[place]!;
  return Math.max(0.3, (spot.quiet ?? SPACE_QUIET[spot.space]) * 0.9 ** otherVoices);
};

/** Distance from a speaker's place to a listener, or undefined when a closed boundary blocks. */
export const distance = (scene: SceneFile, from: string, to: string, addressed: boolean): number | undefined => {
  if (from === to) return addressed ? SAME_SPOT : OTHER_SPOT;
  return scene.places[from]!.near.includes(to) || scene.places[to]!.near.includes(from) ? OTHER_SPOT + OPEN_BOUNDARY : undefined;
};

/** The band for one distance over reach: up to 0.5 clear, to 1 partial, to 2 gist, beyond nothing. */
export const bandFor = (metres: number, reach: number): Band | undefined => {
  const ratio = metres / reach;
  return ratio <= 0.5 ? 'clear' : ratio <= 1 ? 'partial' : ratio <= 2 ? 'gist' : undefined;
};

const fnv = (text: string): number => {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  return (hash >>> 0) / 4294967296;
};

/**
 * Words a partial listener keeps: 100% at the clear edge down to 40% at the far
 * edge, by a mask seeded with the line and the listener so a replay hears the same.
 */
export const maskWords = (text: string, ratio: number, seed: string): string => {
  const keep = 1 - 0.6 * Math.min(1, Math.max(0, (ratio - 0.5) / 0.5));
  return text.split(/\s+/u).map((word, index) => fnv(`${seed}:${index}`) < keep ? word : '...')
    .join(' ').replace(/(?:\.\.\.\s*){2,}/gu, '... ');
};
