import type { SceneFile } from './language.js';
import type { SceneWorld } from './world.js';

export interface DirectorCue {
  readonly next: string | null;
  readonly events: readonly { readonly place: string; readonly text: string }[];
  readonly end: boolean;
  readonly beat: string;
  readonly inner: boolean;
}

const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/** Secret ids whose tells appear in the text, matched as whole words. */
export const tellsIn = (scene: SceneFile, value: string): string[] => {
  const hits: string[] = [];
  for (const member of Object.values(scene.cast)) {
    for (const [secretId, secret] of Object.entries(member.secrets)) {
      if (secret.tells.some(tell => new RegExp(`\\b${escape(tell)}\\b`, 'iu').test(value))) hits.push(secretId);
    }
  }
  return [...new Set(hits)];
};

/** The director's wake text: the whole visible and hidden state, and the exact answer shape. */
export const directorPrompt = (scene: SceneFile, world: SceneWorld, input: { title: string; turns: number; quiet: number }): string => {
  const cast = Object.entries(scene.cast).map(([member, spec]) => {
    const secrets = Object.entries(spec.secrets).map(([secretId, secret]) => `${secretId}: ${secret.text}`);
    const where = world.placeOf(member) ?? 'offstage';
    const tired = world.tirednessOf(member);
    return [`- ${member} (${spec.name ?? member}) at ${where}${tired === undefined ? '' : `, tiredness ${tired.toFixed(2)}`}: ${spec.persona}`,
      spec.goals.length ? `  goals: ${spec.goals.join('; ')}` : '',
      secrets.length ? `  secrets: ${secrets.join('; ')}` : '',
      spec.knows.length ? `  knows: ${spec.knows.join(', ')}` : ''].filter(Boolean).join('\n');
  });
  const recent = world.log.slice(-24).map(entry => `[${entry.place}] ${entry.who === undefined ? '*' : `${world.name(entry.who)}:`} ${entry.text}`);
  return [
    `You direct the scene "${input.title}" of ${scene.scene}. Premise: ${scene.premise}`,
    `Setting: ${scene.setting.place}, ${scene.setting.area}, ${scene.setting.city}. Now: ${world.clock}.`,
    scene.director.style.length ? `Story beats to move through: ${scene.director.style.join(', ')}.` : '',
    `Turns so far in this scene: ${input.turns}; quiet ticks: ${input.quiet}.`,
    'Cast:', ...cast,
    `Occupied places: ${world.occupied().map(place => `${place} (${world.present(place).join(', ')})`).join('; ') || 'none'}.`,
    'Recent:', ...(recent.length ? recent : ['(nothing yet)']),
    '',
    'Choose who acts next. Only someone already in an occupied place can act. You may add physical events a person there could perceive, but never reveal a secret: secrets come out only through the characters themselves. Events cover the world and passers-by only: never write what a cast member does, says or feels, by name or by description, and never show a cast member who is not in that place.',
    'Set inner to true only when the next person faces a charged moment worth deliberating. End the scene when its story has landed or nothing more should happen.',
    'Answer with one JSON object and nothing else: {"next": "<cast id or null>", "events": [{"place": "<place id>", "text": "<one physical event>"}], "end": false, "beat": "<beat name>", "inner": false}'
  ].filter(line => line !== '').join('\n');
};

const firstObject = (reply: string): unknown => {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('director reply has no JSON object');
  return JSON.parse(reply.slice(start, end + 1)) as unknown;
};

/**
 * Parses and checks a director reply. A wrong speaker or a secret-carrying event
 * is dropped, never obeyed; the returned problems are recorded with the cue.
 */
export const parseDirectorCue = (scene: SceneFile, world: SceneWorld, reply: string): { cue: DirectorCue; problems: string[] } => {
  const problems: string[] = [];
  let raw: Record<string, unknown>;
  try {
    const value = firstObject(reply);
    raw = value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch (error) {
    return { cue: { next: null, events: [], end: false, beat: '', inner: false }, problems: [(error as Error).message] };
  }
  const occupied = new Set(world.occupied());
  let next = typeof raw.next === 'string' ? raw.next : null;
  if (next !== null && (scene.cast[next] === undefined || !occupied.has(world.placeOf(next) ?? ''))) {
    problems.push(`director chose ${next}, who cannot act now`);
    next = null;
  }
  const events: { place: string; text: string }[] = [];
  for (const item of Array.isArray(raw.events) ? raw.events.slice(0, 3) : []) {
    const event = item as Record<string, unknown>;
    if (typeof event?.place !== 'string' || typeof event.text !== 'string' || scene.places[event.place] === undefined || event.text.trim() === '') {
      problems.push('director event malformed');
      continue;
    }
    const tells = tellsIn(scene, event.text);
    if (tells.length) { problems.push(`director event carried secret ${tells.join(', ')}`); continue; }
    events.push({ place: event.place, text: event.text.trim().slice(0, 240) });
  }
  return { cue: { next, events, end: raw.end === true, beat: typeof raw.beat === 'string' ? raw.beat.slice(0, 40) : '', inner: raw.inner === true }, problems };
};
