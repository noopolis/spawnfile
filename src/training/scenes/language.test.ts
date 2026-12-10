import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseSceneFile, sceneClockText, sceneMinute } from './language.js';

const examples = path.resolve(import.meta.dirname, '../../../examples/training/scenes');
const example = (name: string): string => readFileSync(path.join(examples, `${name}.yaml`), 'utf8');

const minimal = (extra = ''): string => `
scene: tiny
setting: { city: Berlin, area: Mitte, place: a room }
premise: Two people in a room.
clock: { start: "2025-01-01 09:00" }
director: { model: opus }
judge: { model: opus }
places:
  room: { near: [hall] }
  hall: {}
cast:
  a: { model: sonnet, persona: First., start: room }
  b: { model: sonnet, persona: Second., start: room }
schedule:
  - { at: "09:00", wake: [a] }
${extra}`;

describe('scene language', () => {
  it('parses the three example scenes', () => {
    for (const name of ['brewed-awakening', 'office-day', 'covid-couple']) expect(parseSceneFile(example(name)).scene).toBe(name);
  });

  it('fills defaults', () => {
    const scene = parseSceneFile(minimal());
    expect(scene.clock).toMatchObject({ episode_minutes: 5, day_end: '18:00', nights: 'dream' });
    expect(scene.limits).toEqual({ episode_turns: 16, quiet_ticks: 3 });
    expect(scene.places.room).toMatchObject({ space: 'room', bundles: {} });
    expect(scene.cast.a!.chance).toEqual({ spontaneous: 0, on_silence: 0 });
  });

  it('reports schema problems with their paths', () => {
    expect(() => parseSceneFile(minimal().replace('premise: Two people in a room.', 'premise: ""'))).toThrow(/premise/u);
    expect(() => parseSceneFile('scene: [')).toThrow();
  });

  it('cross-checks every name at once', () => {
    const broken = minimal(`stakes:
  s: { players: [a, ghost], to: a, choice: [x, y], payoff: { x/x: [1, 1] } }`)
      .replace('a: { model: sonnet, persona: First., start: room }', 'a: { model: sonnet, persona: First., start: nowhere, knows: [nope], relations: { zed: friend }, mind: m, secrets: { s1: { text: t, tells: [t] } } }')
      .replace('  - { at: "09:00", wake: [a] }', '  - { at: "09:00", wake: [ghost], open: nowhere }\n  - { at: "10:00", wake: that }\n  - { at: "11:00", arrive: a }')
      .replace('room: { near: [hall] }', 'room: { near: [attic], bundles: { counter-service: { staff: [ghost], menu: {} } } }\n  bus: { space: vehicle }\n  tram: { space: vehicle, stop: bus }');
    let message = '';
    try { parseSceneFile(broken); } catch (error) { message = (error as Error).message; }
    for (const expected of ['knows names unknown secret nope', 'owns secret s1 but does not know it', 'relations names unknown member zed',
      'mind names unknown mind m', 'start names unknown place nowhere', 'names unknown member ghost', 'names unknown place nowhere',
      'wakes "that" without a when trigger', 'arrive needs to', 'near names unknown place attic', 'counter-service.staff names unknown member ghost',
      'places.bus needs a stop', 'places.tram.stop must name a room', 'stakes.s names unknown member ghost', 'stakes.s.to must not be a player', 'no payoff for x/y']) {
      expect(message).toContain(expected);
    }
  });

  it('rejects a mind whose integrator is not a voice', () => {
    const scene = minimal(`minds:
  m: { integrator: self, voices: { shadow: { name: Shadow, persona: p, instructions: i } } }`);
    expect(() => parseSceneFile(scene)).toThrow(/integrator is not one of its voices/u);
  });

  it('turns clock text into scene minutes and back', () => {
    const scene = parseSceneFile(minimal());
    expect(sceneMinute(scene, '09:30', 0)).toBe(570);
    expect(sceneMinute(scene, '09:30', 1)).toBe(1440 + 570);
    expect(sceneMinute(scene, '2025-01-03 08:00', 0)).toBe(2 * 1440 + 480);
    expect(sceneClockText(scene, (1440 + 570) * 60 + 5)).toBe('2025-01-02 09:30:05');
  });
});
