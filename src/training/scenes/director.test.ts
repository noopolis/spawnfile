import { describe, expect, it } from 'vitest';

import { directorPrompt, parseDirectorCue, tellsIn } from './director.js';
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
    expect(directorPrompt(scene, world, { title: 'Opening', turns: 0, quiet: 0 })).toContain('(nothing yet)');
    world.speak('a', 'Hello.');
    world.addEvent('room', 'Rain starts.');
    const prompt = directorPrompt(scene, world, { title: 'Opening', turns: 2, quiet: 1 });
    for (const part of ['"Opening"', 'Story beats to move through: setup, button.', 'a (Ada) at room, tiredness 0.10', 'secrets: debt: Owes money.', 'b (b) at offstage',
      'room (a)', '[room] Ada: Hello.', '[room] * Rain starts.', '"next"']) expect(prompt).toContain(part);
    const bare = parseSceneFile(JSON.stringify({ ...scene, director: { model: 'opus' }, cast: { b: scene.cast.b }, schedule: [{ at: '09:00', wake: ['b'] }] }));
    expect(directorPrompt(bare, new SceneWorld(bare, 0), { title: 'x', turns: 0, quiet: 0 })).toContain('Occupied places: none.');
  });

  it('obeys only legal cues and records every problem', () => {
    const world = new SceneWorld(scene, 0);
    const reply = `Sure: {"next":"a","events":[{"place":"room","text":" A cup falls. "},{"place":"room","text":"He mentions the loan"},{"place":"attic","text":"x"},{"place":"room","text":""},null,{"place":"room","text":"four"}],"end":true,"beat":"${'b'.repeat(50)}","inner":true}`;
    const { cue, problems } = parseDirectorCue(scene, world, reply);
    expect(cue).toEqual({ next: 'a', events: [{ place: 'room', text: 'A cup falls.' }], end: true, beat: 'b'.repeat(40), inner: true });
    expect(problems).toEqual(['director event carried secret debt', 'director event malformed']);
    expect(parseDirectorCue(scene, world, '{"next":"b"}').problems).toEqual(['director chose b, who cannot act now']);
    expect(parseDirectorCue(scene, world, '{"next":"ghost"}').cue.next).toBeNull();
    expect(parseDirectorCue(scene, world, 'no json').problems).toEqual(['director reply has no JSON object']);
    expect(parseDirectorCue(scene, world, '{bad}').cue).toEqual({ next: null, events: [], end: false, beat: '', inner: false });
    expect(parseDirectorCue(scene, world, '[1] {}').cue.next).toBeNull();
    expect(parseDirectorCue(scene, world, '{"next": 3, "events": "x"}').cue).toEqual({ next: null, events: [], end: false, beat: '', inner: false });
  });
});
