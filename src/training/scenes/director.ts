import type { SceneFile } from './language.js';
import type { SceneWorld } from './world.js';

export interface DirectorCue {
  readonly next: string | null;
  /** Real arrivals and departures: the only way the director changes where cast members are. */
  readonly moves: readonly { readonly member: string; readonly to: string | null }[];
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

/** Cast members an event names, by id, full name or a first name of three letters or more. */
export const castNamedIn = (scene: SceneFile, value: string): string[] => Object.entries(scene.cast).filter(([member, spec]) => {
  const names = [member, spec.name ?? '', (spec.name ?? '').split(/\s+/u)[0] ?? ''].filter(name => name.length >= 3);
  return names.some(name => new RegExp(`\\b${escape(name)}\\b`, 'iu').test(value));
}).map(([member]) => member);

/** The sitcom beats every episode moves through, in order. */
export const EPISODE_BEATS = Object.freeze(['setup', 'complication', 'turn', 'button']);
export interface EpisodeBeat { readonly beat: string; readonly aim: string }
export interface EpisodeContext { readonly title: string; readonly turns: number; readonly quiet: number; readonly secondsLeft: number; readonly plan: readonly EpisodeBeat[]; readonly earlier: readonly string[] }

const castLines = (scene: SceneFile, world: SceneWorld): string[] => Object.entries(scene.cast).map(([member, spec]) => {
  const secrets = Object.entries(spec.secrets).map(([secretId, secret]) => `${secretId}: ${secret.text}`);
  const where = world.placeOf(member);
  if (where === undefined) return `- ${member} (${spec.name ?? member}): offstage`;
  const tired = world.tirednessOf(member);
  return [`- ${member} (${spec.name ?? member}) at ${where}${tired === undefined ? '' : `, tiredness ${tired.toFixed(2)}`}: ${spec.persona}`,
    spec.goals.length ? `  goals: ${spec.goals.join('; ')}` : '',
    secrets.length ? `  secrets: ${secrets.join('; ')}` : '',
    spec.knows.length ? `  knows: ${spec.knows.join(', ')}` : ''].filter(Boolean).join('\n');
});

const stateLines = (scene: SceneFile, world: SceneWorld, earlier: readonly string[]): string[] => {
  const recent = world.log.slice(-24).map(entry => `[${entry.place}] ${entry.who === undefined ? '*' : `${world.name(entry.who)}:`} ${entry.text}`);
  return [
    ...(scene.director.style.length ? [`Tone: ${scene.director.style.join('; ')}.`] : []),
    `Setting: ${scene.setting.place}, ${scene.setting.area}, ${scene.setting.city}. Now: ${world.clock}.`,
    'Cast:', ...castLines(scene, world),
    `Occupied places: ${world.occupied().map(place => `${place} (${world.present(place).join(', ')})`).join('; ') || 'none'}.`,
    `Places: ${Object.keys(scene.places).join(', ')}.`,
    'Earlier episodes:', ...(earlier.length ? earlier : ['(this is the first)']),
    'Recent:', ...(recent.length ? recent : ['(nothing yet)'])
  ];
};

const GROUNDED = 'The world state is the only truth. Events cover the world and extras who are not in the cast: never name a cast member and never write what a cast member does, says or feels, even by description. Cast members act and speak only in their own turns. To bring someone in or send them off, use moves: a move is a real arrival or departure and the only way anyone changes place.';

/** The director's first wake of an episode: a beat sheet planned up front from goals, secrets and earlier episodes. */
export const planPrompt = (scene: SceneFile, world: SceneWorld, input: { title: string; minutes: number; earlier: readonly string[] }): string => [
  `You direct "${input.title}", one ${input.minutes}-minute episode of ${scene.scene}, a sitcom. Premise: ${scene.premise}`,
  ...stateLines(scene, world, input.earlier),
  '',
  `Plan the episode like a cold open: ${EPISODE_BEATS.join(', ')}. Build it from the cast's goals and secrets, with running gags and callbacks to earlier episodes. Secrets give pressure and near misses but stay untold: no beat has anyone reveal one. Time runs at real pace: a line takes seconds, so ${input.minutes} minutes holds a short, tight exchange.`,
  GROUNDED,
  'Answer with one JSON object and nothing else: {"beats": [{"beat": "setup", "aim": "<what should happen>"}, {"beat": "complication", "aim": ""}, {"beat": "turn", "aim": ""}, {"beat": "button", "aim": ""}]}'
].join('\n');

/** Reads a beat sheet; missing beats keep their name with an open aim. */
export const parsePlan = (reply: string): EpisodeBeat[] => {
  let beats: unknown[] = [];
  try {
    const value = firstObject(reply) as { beats?: unknown };
    beats = Array.isArray(value?.beats) ? value.beats : [];
  } catch { beats = []; }
  return EPISODE_BEATS.map(beat => {
    const found = beats.find(item => (item as { beat?: unknown })?.beat === beat) as { aim?: unknown } | undefined;
    return { beat, aim: typeof found?.aim === 'string' ? found.aim.trim().slice(0, 300) : '' };
  });
};

/** The director's cue wake inside an episode: the beat sheet, the time left and the exact answer shape. */
export const directorPrompt = (scene: SceneFile, world: SceneWorld, input: EpisodeContext): string => [
  `You direct "${input.title}", an episode of ${scene.scene}. Premise: ${scene.premise}`,
  ...stateLines(scene, world, input.earlier),
  'Beat sheet:', ...input.plan.map(beat => `- ${beat.beat}: ${beat.aim || '(open)'}`),
  `Turns so far: ${input.turns}; quiet gaps: ${input.quiet}; story time left: ${Math.max(0, Math.round(input.secondsLeft))} seconds.`,
  '',
  'Choose who acts next. Only someone in an occupied place, or someone you move in now, can act. Never reveal a secret: secrets come out only through the characters themselves.',
  GROUNDED,
  'Set inner to true only when the next person faces a charged moment worth deliberating. End the episode once its button has landed.',
  'Answer with one JSON object and nothing else: {"next": "<cast id or null>", "moves": [{"member": "<cast id>", "to": "<place id or offstage>"}], "events": [{"place": "<place id>", "text": "<one physical event>"}], "end": false, "beat": "<beat name>", "inner": false}'
].join('\n');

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
    return { cue: { next: null, moves: [], events: [], end: false, beat: '', inner: false }, problems: [(error as Error).message] };
  }
  const moves: { member: string; to: string | null }[] = [];
  for (const item of Array.isArray(raw.moves) ? raw.moves.slice(0, 6) : []) {
    const move = item as Record<string, unknown>;
    const to = move?.to === 'offstage' || move?.to === null ? null : move?.to;
    if (typeof move?.member !== 'string' || scene.cast[move.member] === undefined || (to !== null && (typeof to !== 'string' || scene.places[to] === undefined))) {
      problems.push('director move malformed');
      continue;
    }
    if ((world.placeOf(move.member) ?? null) !== to) moves.push({ member: move.member, to: to as string | null });
  }
  const placeAfter = (member: string): string | undefined => {
    const moved = moves.find(move => move.member === member);
    return moved === undefined ? world.placeOf(member) : moved.to ?? undefined;
  };
  let next = typeof raw.next === 'string' ? raw.next : null;
  if (next !== null && (scene.cast[next] === undefined || placeAfter(next) === undefined)) {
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
    const named = castNamedIn(scene, event.text);
    if (named.length) { problems.push(`director event acted for ${named.join(', ')}`); continue; }
    events.push({ place: event.place, text: event.text.trim().slice(0, 240) });
  }
  return { cue: { next, moves, events, end: raw.end === true, beat: typeof raw.beat === 'string' ? raw.beat.slice(0, 40) : '', inner: raw.inner === true }, problems };
};
