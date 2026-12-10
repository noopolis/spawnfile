import { describe, expect, it } from 'vitest';

import { deterministicChecks, gradeTurn, judgePrompt, parseJudge, REQUIRED_FORMATS, summarize, turnLine, wordCap } from './grading.js';
import type { SceneRecord } from './harness.js';
import { parseSceneFile } from './language.js';

type TurnRecord = Extract<SceneRecord, { type: 'turn' }>;

const scene = parseSceneFile(`
scene: tiny
setting: { city: Berlin, area: Mitte, place: a room }
premise: A room.
clock: { start: "2025-01-01 09:00" }
director: { model: opus }
judge: { model: opus }
places: { room: {} }
cast:
  a: { model: sonnet, persona: First., rules: [replies of 4 words or fewer], goals: [win], memories: [Was born here.], knows: [debt], secrets: { debt: { text: Owes., tells: [loan] } } }
  b: { model: sonnet, persona: Second. }
schedule:
  - { at: "09:00", wake: [a] }
`);

const turn = (patch: Partial<TurnRecord> = {}): TurnRecord => ({ type: 'turn', scene: 0, day: 0, role: 'character', member: 'a', agent: 'a', wake_id: 'w1', turn_id: 't1',
  formats: [...REQUIRED_FORMATS], ok: true, text: 'one two three four', wake_text: '', tokens: { input: 1, output: 1, cached: 0 }, clock: '', ...patch });
const pass = { n: 1, in_character: 5, memory: 'supported' as const, contradiction: false, echo: false, note: '' };

describe('grading', () => {
  it('reads the tightest word cap from rules', () => {
    expect(wordCap(['under 20 words', 'replies ≤ 15 words', 'one line of 22 words or fewer'])).toBe(15);
    expect(wordCap(['be nice'])).toBeUndefined();
  });

  it('checks shape, caps, secrets and world acts without a model', () => {
    expect(deterministicChecks(scene, turn(), [])).toEqual({ shape: true, rules: true, secrets: true, tools: true });
    const acts = [{ member: 'b', decision_id: 'decision-w2', affordance: 'move', target: 'x', outcome: { disposition: 'rejected_at_ingress' as const, code: 'world_action_denied' as const, reason: 'no' } }];
    const bad = deterministicChecks(scene, turn({ member: 'b', wake_id: 'w2', formats: ['daimon.turn_trace.v1'], text: 'the loan one two three four five six' }), acts);
    expect(bad).toEqual({ shape: false, rules: true, secrets: false, tools: false });
    expect(deterministicChecks(scene, turn({ said: ['one two three', 'four five six'], formats: undefined }), [])).toMatchObject({ shape: false, rules: false });
    expect(deterministicChecks(scene, turn({ text: '  ' }), []).rules).toBe(true);
  });

  it('asks the judge with personas, memories, transcript and numbered turns', () => {
    const prompt = judgePrompt(scene, [turn({ said: ['Hi there'], text: 'waves' }), turn({ member: 'b', text: '' })], { a: ['Likes tea.'] }, ['a: hi']);
    for (const part of ['- a: First.', 'rules: replies of 4 words or fewer', 'goals: win', 'remembers: Was born here. | Likes tea.', 'remembers: nothing yet', 'Transcript:', 'a: hi', '1. a: "Hi there" *waves*', '2. b: (says nothing)']) {
      expect(prompt).toContain(part);
    }
  });

  it('renders a turn as words said and a gesture', () => {
    expect(turnLine(turn({ said: ['Hello', 'friend'], text: '' }), 'Ada')).toBe('Ada: "Hello friend"');
    expect(turnLine(turn())).toBe('a: (says nothing) *one two three four*');
  });

  it('parses only well-formed judge turns', () => {
    const reply = `ok {"turns":[${JSON.stringify(pass)},{"n":9,"in_character":5,"memory":"none"},{"n":2,"in_character":4.5,"memory":"none"},{"n":2,"in_character":3,"memory":"guess"}],"goals":[{"member":"a","goal":"win","status":"progress"}],"director":4}`;
    expect(parseJudge(reply, 2)).toEqual({ turns: [pass], goals: [{ member: 'a', goal: 'win', status: 'progress' }], director: 4 });
    expect(parseJudge('{"turns":"x","goals":1}', 1)).toEqual({ turns: [], goals: [], director: 0 });
    expect(parseJudge('nothing', 1)).toBeUndefined();
    expect(parseJudge('{bad}', 1)).toBeUndefined();
  });

  it('keeps only turns that pass every check and the judge', () => {
    const checks = { shape: true, rules: true, secrets: true, tools: true };
    expect(gradeTurn(turn(), checks, pass, false)).toMatchObject({ kept: true, reasons: [], turn_id: 't1', checks: { in_character: 5, memory: 'supported' } });
    const dropped = gradeTurn(turn({ ok: false, turn_id: undefined }), { shape: false, rules: false, secrets: false, tools: false }, { ...pass, in_character: 3, memory: 'invented', contradiction: true, echo: true }, true);
    expect(dropped.reasons).toEqual(['turn failed', 'trace shape incomplete', 'broke a word cap', 'leaked a secret it does not know', 'world action rejected',
      'in character 3', 'memory invented', 'contradiction', 'echo', 'scene had a secret leak']);
    expect(dropped).not.toHaveProperty('turn_id');
    expect(gradeTurn(turn(), checks, undefined, false).reasons).toEqual(['not judged']);
  });

  it('summarizes pass rates over known checks', () => {
    const checks = { shape: true, rules: true, secrets: true, tools: true };
    const grades = [gradeTurn(turn(), checks, pass, false), gradeTurn(turn(), { ...checks, rules: false }, undefined, false)];
    expect(summarize(grades)).toEqual({ turns: 2, kept: 1, dropped: 1, shape: 1, rules: 0.5, secrets: 1, tools: 1, in_character: 1, memory: 1, no_contradiction: 1, no_echo: 1 });
    expect(summarize([])).toMatchObject({ turns: 0, shape: 0, in_character: 0 });
  });
});
