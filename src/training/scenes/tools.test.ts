import { describe, expect, it } from 'vitest';

import { parseSceneFile } from './language.js';
import { sceneVerbsV1 } from './tools.js';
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
    near: [street]
    has:
      house_rules: [No laptops.]
      notices: [Closed Mondays.]
      counter: { staff: [barista], items: { espresso: { eases: 0.4 } } }
      self_service: { items: { water: { eases: 0.1 } } }
      objects: { newspaper: {} }
  street: {}
  bus: { kind: vehicle, stop: street }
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

const verbs = (world: SceneWorld, member: string): Record<string, readonly string[]> =>
  Object.fromEntries(sceneVerbsV1.affordances(world, member).map(item => [item.affordance, item.targets]));

describe('scene verbs v1', () => {
  it('always lists the same verbs; places only shape their targets', () => {
    const world = new SceneWorld(scene, 0);
    expect(sceneVerbsV1.affordances(world, 'barista').map(item => item.affordance)).toEqual([...sceneVerbsV1.verbs]);
    expect(sceneVerbsV1.affordances(world, 'away').map(item => item.affordance)).toEqual([...sceneVerbsV1.verbs]);
    expect(verbs(world, 'barista')).toMatchObject({ speak: ['everyone', 'boss', 'guest'], move: ['street'], board: [], leave: [], take: ['espresso', 'water', 'newspaper'] });
    expect(verbs(world, 'guest').take).toEqual(['water', 'newspaper']);
    expect(verbs(world, 'away')).toMatchObject({ speak: [], hand: [], take: [] });
  });

  it('composes everything audible and readable into one listen sense', () => {
    const world = new SceneWorld(scene, 0);
    world.speak('barista', 'Morning.');
    world.record({ place: 'cafe', kind: 'speech', who: 'barista', to: 'guest', text: 'psst' });
    const heard = sceneVerbsV1.observe(world, 'guest', 'listen')!;
    expect(heard).toMatchObject({ sense: 'listen', place: 'cafe', present: ['barista', 'boss'], readable: ['House rule: No laptops.', 'Closed Mondays.'], holding: ['deflect', 'own-up'], tiredness: 0.6 });
    expect(heard.heard).toEqual([{ clock: 540, who: 'barista', text: 'Morning.' }, { clock: 540, who: 'barista', whispered: true, text: 'psst' }]);
    expect(sceneVerbsV1.observe(world, 'away', 'surroundings')).toMatchObject({ place: null, present: [], readable: [], tiredness: null });
    expect(sceneVerbsV1.observe(world, 'guest', 'smell')).toBeUndefined();
  });

  it('speaks by volume: whisper to one, say to the place, shout to nearby places', () => {
    const world = new SceneWorld(scene, 0);
    expect(sceneVerbsV1.act(world, 'barista', 'speak', 'guest', { text: 'just you', volume: 'whisper' })).toMatchObject({ disposition: 'queued', effect: 'barista whispers to guest.' });
    expect(sceneVerbsV1.act(world, 'barista', 'speak', 'everyone', 'hello all')).toMatchObject({ effect: 'barista says.' });
    expect(sceneVerbsV1.act(world, 'barista', 'speak', 'everyone', { text: 'FIRE', volume: 'shout' })).toMatchObject({ effect: 'barista shouts.' });
    expect(world.log.map(entry => [entry.place, entry.to ?? null, entry.text])).toEqual([
      ['cafe', 'guest', '(to guest) just you'], ['cafe', null, 'hello all'], ['cafe', null, 'FIRE'], ['street', null, '(shouting from cafe) FIRE']]);
    expect(sceneVerbsV1.act(world, 'barista', 'speak', 'everyone', { text: 'x', volume: 'whisper' })).toMatchObject({ reason: 'whisper_needs_a_listener' });
    expect(sceneVerbsV1.act(world, 'barista', 'speak', 'everyone', { text: 'x', volume: 'sing' })).toMatchObject({ reason: 'input_not_granted' });
    expect(sceneVerbsV1.act(world, 'barista', 'speak', 'everyone', '  ')).toMatchObject({ reason: 'input_not_granted' });
    expect(sceneVerbsV1.act(world, 'barista', 'speak', 'everyone', { text: '' })).toMatchObject({ reason: 'input_not_granted' });
    expect(sceneVerbsV1.act(world, 'barista', 'speak', 'everyone', 7)).toMatchObject({ reason: 'input_not_granted' });
    expect(sceneVerbsV1.act(world, 'barista', 'speak', 'everyone', { text: 'default volume' })).toMatchObject({ disposition: 'queued' });
  });

  it('moves, boards at a stop, leaves at the stop and waits', () => {
    const world = new SceneWorld(scene, 0);
    expect(sceneVerbsV1.act(world, 'guest', 'board', 'bus')).toMatchObject({ reason: 'target_not_granted' });
    expect(sceneVerbsV1.act(world, 'guest', 'move', 'street')).toMatchObject({ effect: 'guest goes to street.' });
    expect(sceneVerbsV1.act(world, 'guest', 'board', 'bus')).toMatchObject({ effect: 'guest boards bus.' });
    expect(verbs(world, 'guest')).toMatchObject({ move: [], leave: ['street'] });
    expect(sceneVerbsV1.act(world, 'guest', 'leave', 'street')).toMatchObject({ effect: 'guest gets off at street.' });
    expect(sceneVerbsV1.act(world, 'guest', 'wait', 'self')).toMatchObject({ effect: 'guest waits.' });
    expect(sceneVerbsV1.act(world, 'guest', 'fly', 'self')).toMatchObject({ reason: 'affordance_not_granted' });
  });

  it('serves over the counter by take then hand, and the drink eases its drinker', () => {
    const world = new SceneWorld(scene, 0);
    expect(sceneVerbsV1.act(world, 'guest', 'take', 'espresso')).toMatchObject({ reason: 'target_not_granted' });
    expect(sceneVerbsV1.act(world, 'barista', 'take', 'espresso')).toMatchObject({ effect: 'barista takes the espresso.' });
    expect(world.held('barista')).toContain('espresso');
    expect(sceneVerbsV1.act(world, 'barista', 'hand', 'guest', 'scone')).toMatchObject({ reason: 'input_not_granted' });
    expect(sceneVerbsV1.act(world, 'barista', 'hand', 'guest', 'espresso')).toMatchObject({ effect: 'barista hands guest the espresso.' });
    expect(world.tirednessOf('guest')).toBeCloseTo(0.2);
    expect(sceneVerbsV1.act(world, 'guest', 'take', 'water')).toMatchObject({ disposition: 'queued' });
    expect(world.tirednessOf('guest')).toBeCloseTo(0.1);
    expect(sceneVerbsV1.act(world, 'guest', 'take', 'newspaper')).toMatchObject({ disposition: 'queued' });
    expect(world.looseIn('cafe')).toEqual([]);
    expect(world.held('guest')).toContain('newspaper');
    expect(sceneVerbsV1.act(world, 'guest', 'hand', 'barista', 'newspaper')).toMatchObject({ disposition: 'queued' });
    expect(world.held('barista')).toContain('newspaper');
    expect(world.log.filter(entry => entry.kind === 'act')).toHaveLength(5);
  });

  it('makes a stake choice by handing the chosen note in person, once', () => {
    const world = new SceneWorld(scene, 0);
    expect(sceneVerbsV1.act(world, 'guest', 'hand', 'boss', 'deflect')).toMatchObject({ effect: 'guest hands boss a folded note.' });
    expect(world.held('guest')).toEqual([]);
    expect(sceneVerbsV1.act(world, 'guest', 'hand', 'boss', 'own-up')).toMatchObject({ reason: 'target_not_granted' });
    expect(sceneVerbsV1.act(world, 'barista', 'hand', 'boss', 'own-up')).toMatchObject({ disposition: 'queued' });
    expect(world.payoffs()).toEqual({ s: { barista: 0, guest: 2 } });
    expect(sceneVerbsV1.act(world, 'away', 'hand', 'boss', 'x')).toMatchObject({ reason: 'target_not_granted' });
  });

  it('numbers receipts per world', () => {
    const world = new SceneWorld(scene, 0);
    const first = sceneVerbsV1.act(world, 'guest', 'wait', 'self');
    const second = sceneVerbsV1.act(world, 'guest', 'wait', 'self');
    expect([first, second].map(item => item.disposition === 'queued' ? item.receipt_id : '')).toEqual(['scene-act-0-1', 'scene-act-0-2']);
  });
});
