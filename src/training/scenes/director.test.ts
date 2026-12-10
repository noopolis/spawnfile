import { describe, expect, it } from 'vitest';

import { castNamedIn, directorPrompt, parseDirectorCue, parsePlan, planPrompt, tellsIn } from './director.js';
import { parseSceneFile } from './language.js';
import { SceneWorld } from './world.js';

const scene = parseSceneFile(`
scene: tiny
setting: { city: Berlin, area: Mitte, place: a room }
premise: A room.
clock: { start: "2025-01-01 09:00" }
director: { model: opus, style: [setup, button] }
judge: { model: opus }
places: { room: {}, hall: {} }
cast:
  a: { name: Ada, model: sonnet, persona: First., start: room, goals: [win], knows: [debt], secrets: { debt: { text: Owes money., tells: [loan, "in debt"] } }, needs: { tiredness: { per_hour: 0.1 } } }
  b: { model: sonnet, persona: Second. }
schedule:
  - { at: "09:00", wake: [a] }
`);

describe('director', () => {
  it('finds tells as whole words only', () => {
    expect(tellsIn(scene, 'He took a Loan.')).toEqual(['debt']);
    expect(tellsIn(scene, 'deep in debt now')).toEqual(['debt']);
    expect(tellsIn(scene, 'loans and loanwords')).toEqual([]);
  });

  it('shows the whole state and the answer shape', () => {
    const world = new SceneWorld(scene, 0);
    expect(directorPrompt(scene, world, { title: 'Opening', turns: 0, quiet: 0, secondsLeft: 300, plan: [], earlier: [] })).toContain('(nothing yet)');
    world.speak('a', 'Hello.');
    world.addEvent('room', 'Rain starts.');
    const prompt = directorPrompt(scene, world, { title: 'Opening', turns: 2, quiet: 1, secondsLeft: 120.4, plan: [{ beat: 'setup', aim: 'Coffee.' }, { beat: 'button', aim: '' }], earlier: ['- Before: a joke'] });
    for (const part of ['"Opening"', 'Tone: setup; button.', 'a (Ada) at room, tiredness 0.10', 'secrets: debt: Owes money.', 'b (b): offstage',
      'room (a)', '[room] Ada: Hello.', '[room] * Rain starts.', '"next"', '"moves"', '- setup: Coffee.', '- button: (open)', '- Before: a joke', 'story time left: 120 seconds']) expect(prompt).toContain(part);
    const bare = parseSceneFile(JSON.stringify({ ...scene, director: { model: 'opus' }, cast: { b: scene.cast.b }, schedule: [{ at: '09:00', wake: ['b'] }] }));
    expect(directorPrompt(bare, new SceneWorld(bare, 0), { title: 'x', turns: 0, quiet: 0, secondsLeft: -5, plan: [], earlier: [] })).toContain('Occupied places: none.');
  });

  it('plans an episode as a beat sheet and reads it back', () => {
    const world = new SceneWorld(scene, 0);
    const prompt = planPrompt(scene, world, { title: 'Opening', minutes: 5, earlier: [] });
    for (const part of ['5-minute episode of tiny, a sitcom', 'setup, complication, turn, button', '(this is the first)', 'only way anyone changes place']) expect(prompt).toContain(part);
    expect(parsePlan('{"beats":[{"beat":"turn","aim":" Ada slips. "},{"beat":"button","aim":3},"x"]}')).toEqual([
      { beat: 'setup', aim: '' }, { beat: 'complication', aim: '' }, { beat: 'turn', aim: 'Ada slips.' }, { beat: 'button', aim: '' }]);
    expect(parsePlan('no plan').map(beat => beat.aim)).toEqual(['', '', '', '']);
    expect(parsePlan('{"beats":"x"}')).toHaveLength(4);
  });

  it('moves cast only through checked arrivals and departures', () => {
    const world = new SceneWorld(scene, 0);
    const { cue, problems } = parseDirectorCue(scene, world, '{"next":"b","moves":[{"member":"b","to":"room"},{"member":"a","to":"room"},{"member":"ghost","to":"room"},{"member":"a","to":"attic"},{"member":"a","to":"offstage"}]}');
    expect(cue).toMatchObject({ next: 'b', moves: [{ member: 'b', to: 'room' }, { member: 'a', to: null }] });
    expect(problems).toEqual(['director move malformed', 'director move malformed']);
    expect(parseDirectorCue(scene, world, '{"next":"a","moves":[{"member":"a","to":null}]}').problems).toEqual(['director chose a, who cannot act now']);
  });

  it('obeys only legal cues and records every problem', () => {
    const world = new SceneWorld(scene, 0);
    const reply = `Sure: {"next":"a","events":[{"place":"room","text":" A cup falls. "},{"place":"room","text":"He mentions the loan"},{"place":"attic","text":"x"},{"place":"room","text":""},null,{"place":"room","text":"four"}],"end":true,"beat":"${'b'.repeat(50)}","inner":true}`;
    const { cue, problems } = parseDirectorCue(scene, world, reply);
    expect(cue).toEqual({ next: 'a', moves: [], events: [{ place: 'room', text: 'A cup falls.' }], end: true, beat: 'b'.repeat(40), inner: true });
    expect(problems).toEqual(['director event carried secret debt', 'director event malformed']);
    const acting = parseDirectorCue(scene, world, '{"next":"a","events":[{"place":"room","text":"Ada sighs and pays."},{"place":"room","text":"Rain on the window."}]}');
    expect(acting.cue.events).toEqual([{ place: 'room', text: 'Rain on the window.' }]);
    expect(acting.problems).toEqual(['director event acted for a']);
    expect(castNamedIn(scene, 'Adamant decor.')).toEqual([]);
    expect(parseDirectorCue(scene, world, '{"next":"b"}').problems).toEqual(['director chose b, who cannot act now']);
    expect(parseDirectorCue(scene, world, '{"next":"ghost"}').cue.next).toBeNull();
    expect(parseDirectorCue(scene, world, 'no json').problems).toEqual(['director reply has no JSON object']);
    expect(parseDirectorCue(scene, world, '{bad}').cue).toEqual({ next: null, moves: [], events: [], end: false, beat: '', inner: false });
    expect(parseDirectorCue(scene, world, '[1] {}').cue.next).toBeNull();
    expect(parseDirectorCue(scene, world, '{"next": 3, "events": "x"}').cue).toEqual({ next: null, moves: [], events: [], end: false, beat: '', inner: false });
  });
});
