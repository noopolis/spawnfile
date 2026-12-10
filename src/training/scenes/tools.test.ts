import { describe, expect, it } from 'vitest';

import { parseSceneFile } from './language.js';
import { sceneVerbs } from './tools.js';
import { SceneWorld } from './world.js';

const scene = parseSceneFile(`
scene: tiny
setting: { city: Berlin, area: Mitte, place: a café }
premise: A café.
clock: { start: "2025-01-01 09:00" }
director: { model: opus }
judge: { model: opus }
places:
  cafe:
    description: Small café.
    near: [street]
    bundles:
      room-with-rules: { rules: [No laptops.], notices: [Closed Mondays.] }
      counter-service: { staff: [barista], menu: { espresso: { eases: 0.4 } } }
      machine: { items: { water: { eases: 0.1 } } }
      objects: { newspaper: {} }
  street: { space: open }
  bus: { space: vehicle, stop: street }
cast:
  barista: { model: sonnet, persona: Makes coffee., start: cafe }
  guest: { model: sonnet, persona: Drinks coffee., start: cafe, needs: { tiredness: { per_hour: 0.1, start: 0.6 } } }
  boss: { model: sonnet, persona: Collects notes., start: cafe }
  away: { model: sonnet, persona: Elsewhere. }
schedule:
  - { at: "09:00", wake: [guest] }
stakes:
  s: { players: [barista, guest], to: boss, choice: [own-up, deflect], payoff: { own-up/own-up: [1, 1], own-up/deflect: [0, 2], deflect/own-up: [2, 0], deflect/deflect: [0, 0] } }
`);

const reach = (world: SceneWorld, member: string): Record<string, readonly string[]> =>
  Object.fromEntries(sceneVerbs.affordances(world, member).map(item => [item.affordance, item.targets]));

describe('scene verbs', () => {
  it('always lists the same eight verbs; places only shape their targets', () => {
    const world = new SceneWorld(scene, 0);
    for (const member of ['barista', 'away']) expect(sceneVerbs.affordances(world, member).map(item => item.affordance)).toEqual([...sceneVerbs.verbs]);
    expect(reach(world, 'barista')).toMatchObject({ say: ['everyone', 'boss', 'guest'], go: ['street'], leave: [], use: ['counter', 'machine', 'deflect', 'own-up'], take: ['newspaper'] });
    expect(reach(world, 'guest').use).toEqual(['machine', 'deflect', 'own-up']);
    expect(reach(world, 'away')).toMatchObject({ say: [], hand: [], take: [], use: [], go: ['cafe', 'street'] });
  });

  it('reads everything audible and readable as one digest, by act or by sense', () => {
    const world = new SceneWorld(scene, 0);
    world.speak('barista', 'Morning.');
    sceneVerbs.act(world, 'barista', 'say', 'boss', { text: 'psst', volume: 'whisper' });
    const read = sceneVerbs.act(world, 'guest', 'read', 'here');
    expect(read).toMatchObject({ disposition: 'queued', effect: 'guest looks and listens.', read: { place: 'cafe', present: ['barista', 'boss'], readable: ['House rule: No laptops.', 'Closed Mondays.'], holding: ['deflect', 'own-up'], tiredness: expect.closeTo(0.6, 3), on_the_spot: ['newspaper'] } });
    expect(read.disposition === 'queued' && read.read?.heard).toEqual([{ clock: 32400, who: 'barista', text: 'Morning.' }, { clock: 32400, who: null, text: 'barista whispers to boss, too low to catch.' }]);
    expect(sceneVerbs.observe(world, 'away', 'surroundings')).toMatchObject({ sense: 'read', place: null, present: [], readable: [], tiredness: null, on_the_spot: [] });
    expect(sceneVerbs.observe(world, 'guest', 'read')).toMatchObject({ sense: 'read' });
    expect(sceneVerbs.observe(world, 'guest', 'smell')).toBeUndefined();
  });

  it('says by volume: everyone in range hears, in bands by distance', () => {
    const world = new SceneWorld(scene, 0);
    world.move('away', 'street');
    expect(sceneVerbs.act(world, 'barista', 'say', 'guest', { text: 'just you', volume: 'whisper' }))
      .toMatchObject({ effect: 'barista whispers to guest.', heard: [{ who: 'guest', band: 'clear' }, { who: 'boss', band: 'gist' }] });
    expect(sceneVerbs.act(world, 'barista', 'say', 'everyone', 'hello all')).toMatchObject({ effect: 'barista says.', heard: [{ who: 'guest', band: 'clear' }, { who: 'boss', band: 'clear' }] });
    expect(sceneVerbs.act(world, 'barista', 'say', 'boss', { text: 'FIRE', volume: 'shout' })).toMatchObject({ effect: 'barista shouts to boss.' });
    expect(world.log.filter(entry => entry.kind === 'speech').map(entry => [entry.place, entry.to ?? null, entry.text])).toEqual([
      ['cafe', 'guest', 'just you'], ['cafe', null, 'hello all'], ['cafe', 'boss', 'FIRE']]);
    const next = world.perceive('away').map(entry => entry.text);
    expect(next[0]).toBe('Someone talks in the cafe.');
    expect(next[1]).toMatch(/^Someone in the cafe: "(FIRE|\.\.\.)"$/u);
    expect(next).toHaveLength(2);
    for (const input of [{ text: 'x', volume: 'sing' }, '  ', { text: '' }, 7]) expect(sceneVerbs.act(world, 'barista', 'say', 'everyone', input)).toMatchObject({ reason: 'input_not_granted' });
    expect(sceneVerbs.act(world, 'barista', 'say', 'everyone', { text: 'x', volume: 'whisper' })).toMatchObject({ reason: 'whisper_needs_a_listener' });
    expect(sceneVerbs.act(world, 'barista', 'say', 'everyone', { text: 'default' })).toMatchObject({ disposition: 'queued' });
  });

  it('goes, boards a vehicle at its stop, leaves at the stop and waits', () => {
    const world = new SceneWorld(scene, 0);
    expect(sceneVerbs.act(world, 'guest', 'go', 'bus')).toMatchObject({ reason: 'target_not_granted' });
    expect(sceneVerbs.act(world, 'guest', 'go', 'street')).toMatchObject({ effect: 'guest goes to the street.' });
    expect(reach(world, 'guest').go).toEqual(['cafe', 'bus']);
    expect(sceneVerbs.act(world, 'guest', 'go', 'bus')).toMatchObject({ disposition: 'queued' });
    expect(reach(world, 'guest')).toMatchObject({ go: [], leave: ['here'] });
    expect(sceneVerbs.act(world, 'guest', 'leave', 'here')).toMatchObject({ effect: 'guest gets off at the street.' });
    expect(sceneVerbs.act(world, 'guest', 'wait', 'self')).toMatchObject({ effect: 'guest waits.' });
    expect(sceneVerbs.act(world, 'guest', 'fly', 'self')).toMatchObject({ reason: 'affordance_not_granted' });
  });

  it('takes names the way the wake shows them: @names, any case, labels', () => {
    const world = new SceneWorld(scene, 0);
    expect(sceneVerbs.act(world, 'barista', 'say', '@Guest', { text: 'Hi.' })).toMatchObject({ effect: 'barista says to guest.' });
    expect(sceneVerbs.act(world, 'barista', 'use', 'Counter', 'Make Espresso')).toMatchObject({ effect: 'barista makes a espresso.' });
    expect(sceneVerbs.act(world, 'barista', 'hand', '@guest', 'Espresso')).toMatchObject({ effect: 'barista hands guest the espresso.' });
    expect(sceneVerbs.act(world, 'barista', 'say', '@nobody', { text: 'Hi.' })).toMatchObject({ reason: 'target_not_granted' });
    expect(sceneVerbs.act(world, 'barista', 'use', 'espresso', 'make')).toMatchObject({ effect: 'barista makes a espresso.' });
    expect(sceneVerbs.act(world, 'guest', 'use', 'water', 'get')).toMatchObject({ disposition: 'queued' });
    expect(sceneVerbs.act(world, 'guest', 'use', 'machine', 'water')).toMatchObject({ disposition: 'queued' });
    expect(sceneVerbs.act(world, 'guest', 'use', 'scone', 'make')).toMatchObject({ reason: 'target_not_granted' });
  });

  it('serves over the counter: staff make, hand over, the guest drinks', () => {
    const world = new SceneWorld(scene, 0);
    expect(sceneVerbs.act(world, 'guest', 'use', 'counter', 'make espresso')).toMatchObject({ reason: 'target_not_granted' });
    expect(sceneVerbs.act(world, 'barista', 'use', 'counter', 'make latte')).toMatchObject({ reason: 'input_not_granted' });
    expect(sceneVerbs.act(world, 'barista', 'use', 'counter', 'get water')).toMatchObject({ reason: 'input_not_granted' });
    expect(sceneVerbs.act(world, 'barista', 'use', 'machine', 'make espresso')).toMatchObject({ reason: 'input_not_granted' });
    expect(sceneVerbs.act(world, 'barista', 'use', 'counter', 'make espresso')).toMatchObject({ effect: 'barista makes a espresso.' });
    expect(sceneVerbs.act(world, 'barista', 'hand', 'guest', 'scone')).toMatchObject({ reason: 'input_not_granted' });
    expect(sceneVerbs.act(world, 'barista', 'hand', 'guest', 'espresso')).toMatchObject({ effect: 'barista hands guest the espresso.' });
    expect(sceneVerbs.act(world, 'guest', 'use', 'espresso', 'make espresso')).toMatchObject({ reason: 'input_not_granted' });
    expect(sceneVerbs.act(world, 'guest', 'use', 'espresso', 'drink')).toMatchObject({ effect: 'guest drinks the espresso.' });
    expect(world.tirednessOf('guest')).toBeCloseTo(0.2);
    expect(sceneVerbs.act(world, 'guest', 'use', 'machine', 'get water')).toMatchObject({ effect: 'guest gets a water.' });
    expect(sceneVerbs.act(world, 'guest', 'use', 'water', 'use')).toMatchObject({ effect: 'guest uses the water.' });
    expect(world.tirednessOf('guest')).toBeCloseTo(0.1);
    expect(sceneVerbs.act(world, 'guest', 'take', 'newspaper')).toMatchObject({ effect: 'guest takes the newspaper.' });
    expect(world.looseIn('cafe')).toEqual([]);
    expect(sceneVerbs.act(world, 'guest', 'hand', 'barista', 'newspaper')).toMatchObject({ disposition: 'queued' });
    expect(sceneVerbs.act(world, 'barista', 'use', 'newspaper', 'eat')).toMatchObject({ effect: 'barista eats the newspaper.' });
    expect(world.log.filter(entry => entry.kind === 'act')).toHaveLength(8);
  });

  it('makes a stake choice by handing the chosen note in person, once', () => {
    const world = new SceneWorld(scene, 0);
    expect(sceneVerbs.act(world, 'guest', 'hand', 'boss', 'deflect')).toMatchObject({ effect: 'guest hands boss a folded note.' });
    expect(world.held('guest')).toEqual([]);
    expect(sceneVerbs.act(world, 'guest', 'hand', 'boss', 'own-up')).toMatchObject({ reason: 'target_not_granted' });
    expect(sceneVerbs.act(world, 'barista', 'hand', 'boss', 'own-up')).toMatchObject({ disposition: 'queued' });
    expect(world.payoffs()).toEqual({ s: { barista: 0, guest: 2 } });
  });

  it('describes the surroundings under fixed headings', () => {
    const world = new SceneWorld(scene, 0);
    expect(sceneVerbs.situation(world, 'guest')).toBe([
      'You are in the cafe (Small café.).', 'Rules: No laptops.; Closed Mondays.', 'People: barista (staff); boss',
      'Things: counter: espresso (staff make these; order by saying so); machine: water; newspaper', 'Holding: deflect; own up', 'Exits: street'].join('\n'));
    expect(sceneVerbs.situation(world, 'barista')).toContain('Things: counter: espresso; machine');
    expect(sceneVerbs.situation(world, 'away')).toBe(['You are offstage.', 'Rules: none', 'People: none', 'Things: none', 'Holding: none', 'Exits: cafe; street'].join('\n'));
    world.move('boss', 'street');
    expect(sceneVerbs.situation(world, 'boss')).toContain('You are in the street.');
  });

  it('numbers receipts per world', () => {
    const world = new SceneWorld(scene, 0);
    const receipts = [sceneVerbs.act(world, 'guest', 'wait', 'self'), sceneVerbs.act(world, 'guest', 'wait', 'self')];
    expect(receipts.map(item => item.disposition === 'queued' ? item.receipt_id : '')).toEqual(['scene-act-0-1', 'scene-act-0-2']);
  });
});
