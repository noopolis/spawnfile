import { describe, expect, it } from 'vitest';

import { castSpecs, DIRECTOR_ID, JUDGE_ID, SceneCast, voiceId } from './cast.js';
import { parseSceneFile } from './language.js';
import type { SceneAgentPort } from './ports.js';
import { characterInstructions, deliveryText, dreamText, seedText, voiceInstructions } from './prompts.js';

const scene = parseSceneFile(`
scene: tiny
setting: { city: Buenos Aires, area: Almagro, place: a flat }
premise: A flat.
clock: { start: "2020-03-25 07:00" }
director: { model: fable }
judge: { model: opus }
places: { room: {} }
minds:
  m: { integrator: self, voices: { shadow: { name: Shadow, persona: Hidden side., instructions: Be blunt., model: sonnet }, self: { name: Self, persona: Centre., instructions: Integrate. } } }
cast:
  mara: { name: Mara, model: opus, persona: Teacher., mind: m, rules: [short], goals: [routine], relations: { julian: partner }, knows: [debt] }
  julian: { model: opus, persona: Engineer., secrets: { debt: { text: Owes rent., tells: [loan] } }, knows: [debt] }
schedule:
  - { at: "09:00", wake: [mara] }
`);

describe('scene cast', () => {
  it('declares characters, voices, director and judge', () => {
    const specs = castSpecs(scene, () => ({ url: 'http://w', token: 't' }));
    expect(specs.map(spec => [spec.id, spec.role, spec.model, spec.world !== undefined])).toEqual([
      ['mara', 'character', 'opus', true], [voiceId('mara', 'shadow'), 'voice', 'sonnet', false], ['mara-self', 'voice', 'opus', false],
      ['julian', 'character', 'opus', true], [DIRECTOR_ID, 'director', 'fable', false], [JUDGE_ID, 'judge', 'opus', false]]);
    expect(specs[1]!.name).toBe('Shadow of Mara');
  });

  it('writes identity documents without other people\'s secrets', () => {
    const mara = characterInstructions(scene, 'mara');
    for (const part of ['# Mara', 'You live in Buenos Aires (Almagro).', '- short', '- routine', '- julian: partner', '## Only you know\nKeep these to yourself: never say, hint or joke about them to anyone.\n- Owes rent.', 'Never mention being an AI']) expect(mara).toContain(part);
    expect(characterInstructions(scene, 'julian')).toContain('# julian');
    expect(voiceInstructions(scene, 'mara', 'shadow')).toContain('# Shadow of Mara');
    expect(deliveryText(scene, 'room', '07:00', [])).toBe('#room (a flat, 07:00)\n(quiet)');
    expect(deliveryText(scene, 'room', '07:00', [{ second: 0, minute: 0, place: 'room', kind: 'speech', who: 'julian', text: 'Hola' }, { second: 0, minute: 0, place: 'room', kind: 'event', text: 'Rain.' }], 'note'))
      .toBe('#room (a flat, 07:00)\njulian: Hola\n* Rain.\n\nnote');
    expect(seedText(['one'])).toContain('- one');
    expect(dreamText('2020-03-25 22:30')).toContain('Night after 2020-03-25 22:30');
  });

  it('starts every agent, wakes by id and stops all of them', async () => {
    const stopped: string[] = [];
    const freshened: string[] = [];
    const port: SceneAgentPort = { start: spec => Promise.resolve({ wake: () => Promise.resolve({ ok: true, text: spec.id, tokens: { input: 0, output: 0, cached: 0 }, durationMs: 0 }), stop: () => { stopped.push(spec.id); return Promise.resolve(); }, ...(spec.id === 'judge' ? {} : { fresh: () => { freshened.push(spec.id); return Promise.resolve(); } }) }) };
    const specs = castSpecs(scene, () => ({ url: 'http://w', token: 't' }));
    const cast = await SceneCast.start(port, specs, new Set(['mara', 'judge']));
    expect((await cast.wake('mara', { id: 'w', kind: 'manual', text: 'x' })).text).toBe('mara');
    expect(() => cast.wake('julian', { id: 'w', kind: 'manual', text: 'x' })).toThrow('scene agent julian was not started');
    expect(cast.spec('judge')?.role).toBe('judge');
    await cast.fresh();
    await cast.fresh(['judge']);
    expect(freshened).toEqual(['mara']);
    await cast.stop();
    expect(stopped).toEqual(['mara', 'judge']);
  });

  it('stops what started when a later agent fails to start', async () => {
    const stopped: string[] = [];
    const port: SceneAgentPort = { start: spec => spec.id === 'julian' ? Promise.reject(new Error('no')) : Promise.resolve({ wake: () => Promise.reject(new Error('x')), stop: () => { stopped.push(spec.id); return Promise.resolve(); } }) };
    await expect(SceneCast.start(port, castSpecs(scene, () => ({ url: 'http://w', token: 't' })))).rejects.toThrow('no');
    expect(stopped).toEqual(['mara', 'mara-shadow', 'mara-self']);
  });
});
