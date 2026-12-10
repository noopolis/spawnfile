import { describe, expect, it } from 'vitest';

import { parseSceneFile } from './language.js';
import { SceneWorld } from './world.js';

const scene = parseSceneFile(`
scene: tiny
setting: { city: Berlin, area: Mitte, place: a flat }
premise: A flat.
clock: { start: "2025-01-01 09:00", day_end: "12:00" }
director: { model: opus }
judge: { model: opus }
places:
  room: { bundles: { objects: { book: {} } } }
  hall: {}
cast:
  a: { name: Ada, model: sonnet, persona: First., start: room, needs: { tiredness: { per_hour: 0.6, start: 0.5 } } }
  b: { model: sonnet, persona: Second., start: room }
  c: { model: sonnet, persona: Third. }
schedule:
  - { at: "09:00", open: hall, with: [b], episode: Opening, event: { place: hall, text: A door slams. } }
  - { at: "2025-01-01 09:10", arrive: c, to: room, wake: [c], kind: manual }
  - { at: "2025-01-02 09:00", leave: b }
  - { at: "10:00", leave: c }
  - { when: { need: tiredness, above: 0.7 }, wake: that }
stakes:
  s: { players: [a, b], to: c, choice: [x, y], payoff: { x/x: [1, 1], x/y: [0, 2], y/x: [2, 0], y/y: [0, 0] } }
`);

describe('scene world', () => {
  it('starts everyone in place with stake notes in hand', () => {
    const world = new SceneWorld(scene, 0);
    expect(world.clock).toBe('2025-01-01 09:00:00');
    expect(world.dayEnd).toBe(720 * 60);
    expect(world.upcoming()).toEqual([540 * 60, 550 * 60, 600 * 60]);
    expect(world.present('room')).toEqual(['a', 'b']);
    expect(world.placeOf('c')).toBeUndefined();
    expect(world.held('a')).toEqual(['x', 'y']);
    expect(world.looseIn('room')).toEqual(['book']);
    expect(world.name('a')).toBe('Ada');
    expect(world.name('b')).toBe('b');
    expect(world.name('ghost')).toBe('ghost');
  });

  it('applies the schedule once per day and dated entries only on their day', () => {
    const world = new SceneWorld(scene, 0);
    expect(world.due()).toEqual({ wakes: [], opened: [{ title: 'Opening', place: 'hall' }] });
    expect(world.placeOf('b')).toBe('hall');
    expect(world.log.map(entry => entry.kind)).toEqual(['leave', 'arrive', 'event']);
    expect(world.due().opened).toEqual([]);
    world.advance(0);
    world.advance(600);
    expect(world.clock).toBe('2025-01-01 09:10:00');
    expect(world.due().wakes).toEqual([{ member: 'c', kind: 'manual', reason: 'schedule' }]);
    expect(world.placeOf('c')).toBe('room');
    world.advance(3000);
    world.due();
    expect(world.placeOf('c')).toBeUndefined();
    const next = new SceneWorld(scene, 1);
    next.due();
    expect(next.placeOf('b')).toBeUndefined();
    expect(next.placeOf('c')).toBeUndefined();
  });

  it('wakes whoever tires past a trigger, at most once an hour', () => {
    const world = new SceneWorld(scene, 0);
    world.due();
    world.advance(1800);
    expect(world.tirednessOf('a')).toBeCloseTo(0.8);
    expect(world.due().wakes).toContainEqual({ member: 'a', kind: 'schedule', reason: 'tired' });
    world.advance(1800);
    expect(world.due().wakes.filter(wake => wake.member === 'a')).toEqual([]);
    world.advance(3600);
    expect(world.tirednessOf('a')).toBe(1);
    expect(world.due().wakes.filter(wake => wake.member === 'a')).toHaveLength(1);
  });

  it('hears by band: every word nearby, only the gist of a whisper meant for someone else', () => {
    const world = new SceneWorld(scene, 0);
    world.speak('a', '  hello  ');
    world.speak('a', '   ');
    world.utter('a', 'secret', 'whisper', 'c');
    world.addEvent('hall', 'far away');
    expect(world.perceive('b').map(entry => entry.text)).toEqual(['hello', 'Ada whispers to c, too low to catch.']);
    expect(world.perceive('b')).toEqual([]);
    expect(world.perceive('a')).toEqual([]);
    world.move('c', 'room');
    world.move('c', 'room');
    expect(world.utter('a', 'psst', 'whisper', 'c')).toEqual([{ member: 'b', band: 'gist' }, { member: 'c', band: 'clear' }]);
    expect(world.perceive('c').map(entry => entry.text)).toEqual(['(to you) psst']);
    world.speak('c', 'hi');
    world.gesture('c', '  nods slowly.. ');
    expect(world.log.at(-1)).toMatchObject({ kind: 'act', who: 'c', text: 'c nods slowly.' });
    world.gesture('c', ' ');
    world.move('c', undefined);
    world.speak('c', 'gone');
    world.gesture('c', 'waves');
    expect(world.occupied()).toEqual(['room']);
  });

  it('holds things and eases tiredness when one is used up', () => {
    const world = new SceneWorld(scene, 0);
    world.receive('a', 'coffee');
    expect(world.consume('a', 'coffee', 0.3)).toBe(true);
    expect(world.tirednessOf('a')).toBeCloseTo(0.2);
    expect(world.consume('a', 'coffee', 0.3)).toBe(false);
    world.receive('a', 'coffee');
    world.consume('a', 'coffee', 0.9);
    expect(world.tirednessOf('a')).toBe(0);
    world.receive('b', 'coffee');
    expect(world.consume('b', 'coffee', 0.3)).toBe(true);
    world.receive('b', 'coffee');
    expect(world.held('b')).toContain('coffee');
    expect(world.release('b', 'coffee')).toBe(true);
    expect(world.release('ghost', 'coffee')).toBe(false);
    expect(world.pickUp('room', 'book')).toBe(true);
    expect(world.pickUp('nowhere', 'book')).toBe(false);
  });

  it('pays a stake only when both players chose', () => {
    const world = new SceneWorld(scene, 0);
    world.choices.set('s:a', 'x');
    expect(world.payoffs()).toEqual({});
    world.choices.set('s:b', 'y');
    expect(world.payoffs()).toEqual({ s: { a: 0, b: 2 } });
  });
});
