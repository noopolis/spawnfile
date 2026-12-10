import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/u, 'ids are lowercase words joined by hyphens');
const text = z.string().trim().min(1);
const probability = z.number().min(0).max(1);
const clockTime = z.string().regex(/^(?:\d{4}-\d{2}-\d{2} )?\d{2}:\d{2}$/u, 'times are HH:MM or YYYY-MM-DD HH:MM');

const model = z.object({ model: text }).strict();
const secret = z.object({ text, tells: z.array(text).min(1) }).strict();
const voice = z.object({ name: text, persona: text, instructions: text, model: text.optional() }).strict();

const member = z.object({
  name: text.optional(),
  model: text,
  persona: text,
  rules: z.array(text).default([]),
  goals: z.array(text).default([]),
  secrets: z.record(id, secret).default({}),
  knows: z.array(id).default([]),
  relations: z.record(id, text).default({}),
  memories: z.array(text).default([]),
  needs: z.object({ tiredness: z.object({ per_hour: probability, start: probability.default(0.1) }).strict().optional() }).strict().default({}),
  chance: z.object({ spontaneous: probability.default(0), on_silence: probability.default(0) }).strict().default({ spontaneous: 0, on_silence: 0 }),
  mind: id.optional(),
  start: id.optional()
}).strict();

const event = z.object({ place: id, text }).strict();

/** An item; `eases` lowers the tiredness of whoever uses it up (drinks, eats); `seconds` is how long making or using it takes. */
const thing = z.object({ eases: probability.default(0), text: text.optional(), seconds: z.number().int().min(1).max(3600).optional() }).strict();
const things = z.record(id, thing);

/**
 * A place and its bundles (data only, never tools of their own): they decide
 * what the fixed verbs reach here. Vehicles are places you board at a stop.
 */
const place = z.object({
  description: text.optional(),
  space: z.enum(['room', 'open', 'vehicle']).default('room'),
  /** How well voices carry: calm room 1, street 0.7, bar 0.5. Defaults by space. */
  quiet: z.number().min(0.3).max(1).optional(),
  stop: id.optional(),
  near: z.array(id).default([]),
  bundles: z.object({
    'room-with-rules': z.object({ rules: z.array(text).default([]), notices: z.array(text).default([]) }).strict().optional(),
    'counter-service': z.object({ staff: z.array(id).min(1), menu: things }).strict().optional(),
    machine: z.object({ items: things }).strict().optional(),
    objects: things.optional()
  }).strict().default({})
}).strict();
const entry = z.object({
  at: clockTime.optional(),
  when: z.object({ need: z.literal('tiredness'), above: probability }).strict().optional(),
  open: id.optional(),
  with: z.array(id).optional(),
  arrive: id.optional(),
  leave: id.optional(),
  to: id.optional(),
  event: event.optional(),
  wake: z.union([z.literal('that'), z.array(id)]).optional(),
  kind: z.enum(['schedule', 'manual']).default('schedule'),
  /** Opens a five-minute episode with this title at this moment. */
  episode: text.optional()
}).strict().refine(value => (value.at === undefined) !== (value.when === undefined), 'each schedule entry has exactly one of at or when');

/** A two-player choice made by handing the chosen note to `to` in person. */
const stake = z.object({
  players: z.tuple([id, id]),
  to: id,
  choice: z.tuple([id, id]),
  payoff: z.record(z.string().regex(/^[a-z0-9-]+\/[a-z0-9-]+$/u), z.tuple([z.number(), z.number()]))
}).strict();

export const sceneFileSchema = z.object({
  scene: id,
  setting: z.object({ city: text, area: text, place: text }).strict(),
  premise: text,
  clock: z.object({
    start: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/u),
    /** Story time of one episode; time inside it moves with real speaking and doing. */
    episode_minutes: z.number().int().min(1).max(30).default(5),
    day_end: z.string().regex(/^\d{2}:\d{2}$/u).default('18:00'),
    nights: z.enum(['dream', 'none']).default('dream')
  }).strict(),
  director: model.extend({ style: z.array(text).default([]) }).strict(),
  judge: model,
  limits: z.object({ episode_turns: z.number().int().min(2).max(200).default(16), quiet_ticks: z.number().int().min(1).max(20).default(3) }).strict().default({ episode_turns: 16, quiet_ticks: 3 }),
  places: z.record(id, place),
  minds: z.record(id, z.object({ council_chance: probability.default(0.34), voices: z.record(id, voice), integrator: id }).strict()).default({}),
  cast: z.record(id, member),
  schedule: z.array(entry).min(1),
  stakes: z.record(id, stake).default({})
}).strict();

export type SceneFile = z.infer<typeof sceneFileSchema>;
export type SceneMember = SceneFile['cast'][string];
export type SceneEntry = SceneFile['schedule'][number];

const problems = (scene: SceneFile): string[] => {
  const cast = new Set(Object.keys(scene.cast));
  const places = new Set(Object.keys(scene.places));
  const secrets = new Set(Object.values(scene.cast).flatMap(member => Object.keys(member.secrets)));
  const found: string[] = [];
  for (const [name, member] of Object.entries(scene.cast)) {
    for (const secretId of member.knows) if (!secrets.has(secretId)) found.push(`cast.${name}.knows names unknown secret ${secretId}`);
    for (const secretId of Object.keys(member.secrets)) if (!member.knows.includes(secretId)) found.push(`cast.${name} owns secret ${secretId} but does not know it`);
    for (const other of Object.keys(member.relations)) if (!cast.has(other)) found.push(`cast.${name}.relations names unknown member ${other}`);
    if (member.mind !== undefined && scene.minds[member.mind] === undefined) found.push(`cast.${name}.mind names unknown mind ${member.mind}`);
    if (member.start !== undefined && !places.has(member.start)) found.push(`cast.${name}.start names unknown place ${member.start}`);
  }
  for (const [name, mind] of Object.entries(scene.minds)) {
    if (mind.voices[mind.integrator] === undefined) found.push(`minds.${name}.integrator is not one of its voices`);
  }
  for (const [name, spot] of Object.entries(scene.places)) {
    for (const other of spot.near) if (!places.has(other)) found.push(`places.${name}.near names unknown place ${other}`);
    for (const who of spot.bundles['counter-service']?.staff ?? []) if (!cast.has(who)) found.push(`places.${name}.bundles.counter-service.staff names unknown member ${who}`);
    if ((spot.space === 'vehicle') !== (spot.stop !== undefined)) found.push(`places.${name} needs a stop exactly when it is a vehicle`);
    else if (spot.stop !== undefined && (!places.has(spot.stop) || scene.places[spot.stop]!.space === 'vehicle')) found.push(`places.${name}.stop must name a room`);
  }
  scene.schedule.forEach((item, index) => {
    const at = `schedule[${index}]`;
    for (const who of [...(item.with ?? []), ...(Array.isArray(item.wake) ? item.wake : []), item.arrive, item.leave]) {
      if (who !== undefined && !cast.has(who)) found.push(`${at} names unknown member ${who}`);
    }
    for (const where of [item.open, item.to, item.event?.place]) if (where !== undefined && !places.has(where)) found.push(`${at} names unknown place ${where}`);
    if (item.wake === 'that' && item.when === undefined) found.push(`${at} wakes "that" without a when trigger`);
    if (item.arrive !== undefined && item.to === undefined) found.push(`${at} arrive needs to`);
  });
  for (const [name, stakeValue] of Object.entries(scene.stakes)) {
    for (const player of [...stakeValue.players, stakeValue.to]) if (!cast.has(player)) found.push(`stakes.${name} names unknown member ${player}`);
    if (stakeValue.players.includes(stakeValue.to)) found.push(`stakes.${name}.to must not be a player`);
    for (const left of stakeValue.choice) for (const right of stakeValue.choice) {
      if (stakeValue.payoff[`${left}/${right}`] === undefined) found.push(`stakes.${name} has no payoff for ${left}/${right}`);
    }
  }
  return found;
};

/** Parses and cross-checks one scene file; every problem is reported at once. */
export const parseSceneFile = (source: string): SceneFile => {
  const result = sceneFileSchema.safeParse(parseYaml(source));
  if (!result.success) {
    throw new Error(`Invalid scene file: ${result.error.issues.map(issue => `${issue.path.join('.') || 'scene'}: ${issue.message}`).join('; ')}`);
  }
  const found = problems(result.data);
  if (found.length > 0) throw new Error(`Invalid scene file: ${found.join('; ')}`);
  return result.data;
};

/** Minutes since midnight of the scene's first day for HH:MM on day `day`, or an absolute date. */
export const sceneMinute = (scene: SceneFile, value: string, day: number): number => {
  const [datePart, timePart] = value.includes(' ') ? value.split(' ') as [string, string] : [undefined, value];
  const [hours, minutes] = timePart.split(':').map(Number) as [number, number];
  const startDay = Date.parse(`${scene.clock.start.slice(0, 10)}T00:00:00Z`);
  const offsetDays = datePart === undefined ? day : Math.round((Date.parse(`${datePart}T00:00:00Z`) - startDay) / 86_400_000);
  return offsetDays * 1440 + hours * 60 + minutes;
};

/** The wall-clock text of a scene second, for prompts and records. */
export const sceneClockText = (scene: SceneFile, second: number): string => {
  const at = new Date(Date.parse(`${scene.clock.start.slice(0, 10)}T00:00:00Z`) + second * 1000);
  return at.toISOString().slice(0, 19).replace('T', ' ');
};
