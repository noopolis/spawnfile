import type { Volume } from './hearing.js';
import type { SceneWorld } from './world.js';

export interface Affordance { readonly affordance: string; readonly targets: readonly string[]; readonly inputs?: readonly string[]; readonly input?: string }
export type ActOutcome =
  | { readonly disposition: 'queued'; readonly receipt_id: string; readonly apply_tick: number; readonly seconds?: number; readonly effect: string; readonly read?: Record<string, unknown>; readonly heard?: readonly { readonly who: string; readonly band: string }[] }
  | { readonly disposition: 'rejected_at_ingress'; readonly code: 'world_action_denied'; readonly reason: string };

/**
 * The swappable tool layer between a scene world and the world protocol. A
 * layer owns the verb list, what each verb reaches, what it does and how a
 * wake describes the surroundings; the server and harness only call these.
 */
export interface SceneToolLayer {
  readonly id: string;
  readonly senses: readonly string[];
  readonly verbs: readonly string[];
  affordances(world: SceneWorld, member: string): Affordance[];
  observe(world: SceneWorld, member: string, sense: string): Record<string, unknown> | undefined;
  act(world: SceneWorld, member: string, verb: string, target: string, input?: unknown): ActOutcome;
  /** The fixed wake headings: where, rules, people, things, holding, exits. */
  situation(world: SceneWorld, member: string): string;
}

const VERBS = Object.freeze(['read', 'say', 'go', 'leave', 'wait', 'use', 'hand', 'take']);
const VOLUMES = Object.freeze(['whisper', 'normal', 'shout']);
const CONSUME = Object.freeze(['drink', 'eat', 'use']);

const placeSpec = (world: SceneWorld, member: string) => {
  const place = world.placeOf(member);
  return { place, spot: place === undefined ? undefined : world.scene.places[place] };
};

/** Things with actions here: a counter only its staff make from, a machine anyone gets from, and held goods. */
const usable = (world: SceneWorld, member: string): { things: string[]; actions: string[] } => {
  const { spot } = placeSpec(world, member);
  const counter = spot?.bundles['counter-service'];
  const machine = spot?.bundles.machine;
  const things: string[] = [];
  const actions = new Set<string>();
  if (counter?.staff.includes(member)) { things.push('counter'); for (const item of Object.keys(counter.menu)) actions.add(`make ${item}`); }
  if (machine !== undefined) { things.push('machine'); for (const item of Object.keys(machine.items)) actions.add(`get ${item}`); }
  if (world.held(member).length > 0) { things.push(...world.held(member)); for (const action of CONSUME) actions.add(action); }
  return { things, actions: [...actions] };
};

const thingOf = (world: SceneWorld, thing: string): { eases: number; seconds?: number } | undefined => {
  for (const spot of Object.values(world.scene.places)) {
    const spec = spot.bundles['counter-service']?.menu[thing] ?? spot.bundles.machine?.items[thing] ?? spot.bundles.objects?.[thing];
    if (spec !== undefined) return spec;
  }
  return undefined;
};

/** Speaking pace: about 2.5 words a second, plus a short pause. */
export const speakingSeconds = (text: string): number => Math.ceil(text.trim().split(/\s+/u).length / 2.5) + 2;
/** Default real durations, in seconds, for doing rather than speaking. */
const SECONDS = Object.freeze({ read: 3, go: 20, leave: 20, wait: 20, hand: 3, take: 3, make: 45, get: 20, consume: 30 });

const spoken = (input: unknown): { text: string; volume: string } | undefined => {
  if (typeof input === 'string') return input.trim() === '' ? undefined : { text: input.trim(), volume: 'normal' };
  if (typeof input !== 'object' || input === null) return undefined;
  const { text, volume } = input as { text?: unknown; volume?: unknown };
  if (typeof text !== 'string' || text.trim() === '') return undefined;
  return { text: text.trim(), volume: typeof volume === 'string' ? volume : 'normal' };
};

const receipts = new WeakMap<SceneWorld, number>();
/** One way to write a name: no @, any case, dashes as spaces. */
const plain = (value: string): string => value.replace(/^@/u, '').replace(/[-_]+/gu, ' ').replace(/\s+/gu, ' ').trim().toLowerCase();

/**
 * Finds what a verb names among what it may reach. Agents write what their
 * wake shows (a display name, a label, a first name), never ids, so every
 * candidate answers to its id, its label, and for people their name and first name.
 */
const resolve = (world: SceneWorld, candidates: readonly string[], value: unknown): string | undefined => {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const wanted = plain(value);
  const keys = (candidate: string): string[] => {
    const name = world.scene.cast[candidate] === undefined ? undefined : world.name(candidate);
    const first = name?.split(' ')[0];
    return [candidate, label(candidate), ...(name === undefined ? [] : [name]), ...(first !== undefined && first.length >= 3 ? [first] : [])].map(plain);
  };
  return candidates.find(candidate => plain(candidate) === wanted) ?? candidates.find(candidate => keys(candidate).includes(wanted));
};

const deny = (reason: string): ActOutcome => ({ disposition: 'rejected_at_ingress', code: 'world_action_denied', reason });
const label = (thing: string): string => thing.replaceAll('-', ' ');

/** Everything in reach, as one digest: heard speech, readable rules and notices, people, things, hands. */
const digest = (world: SceneWorld, member: string): Record<string, unknown> => {
  const { place, spot } = placeSpec(world, member);
  const rules = spot?.bundles['room-with-rules'];
  return {
    clock: world.clock, place: place ?? null,
    present: place === undefined ? [] : world.present(place).filter(other => other !== member).map(other => world.name(other)),
    heard: world.log.filter(entry => world.perceives(member, entry)).slice(-10).map(entry => world.view(member, entry))
      .map(entry => ({ clock: entry.second, who: entry.who === undefined ? null : world.name(entry.who), text: entry.text })),
    readable: [...(rules?.rules ?? []).map(rule => `House rule: ${rule}`), ...(rules?.notices ?? [])],
    things: usable(world, member).things, on_the_spot: place === undefined ? [] : world.looseIn(place),
    holding: world.held(member), tiredness: world.tirednessOf(member) ?? null
  };
};

/**
 * The fixed eight verbs of the Noopolis tools design (2026-12-10 draft): the
 * list never changes turn to turn; places shape only what the verbs reach,
 * through data bundles. Hearing has three bands here: a whisper reaches only
 * its listener, normal speech the whole place, a shout the place clearly and
 * nearby places as gist with no words. Scene rooms have no inner geometry.
 */
export const sceneVerbs: SceneToolLayer = Object.freeze({
  id: 'noopolis.verbs.draft-2026-12-10',
  senses: Object.freeze(['read']),
  verbs: VERBS,

  affordances(world: SceneWorld, member: string): Affordance[] {
    const { place, spot } = placeSpec(world, member);
    const others = place === undefined ? [] : world.present(place).filter(other => other !== member);
    const inVehicle = spot?.space === 'vehicle';
    const rooms = Object.entries(world.scene.places)
      .filter(([name, spec]) => name !== place && (spec.space !== 'vehicle' || spec.stop === place)).map(([name]) => name);
    const held = world.held(member);
    const use = usable(world, member);
    return [
      { affordance: 'read', targets: ['here'] },
      { affordance: 'say', targets: place === undefined ? [] : ['everyone', ...others], inputs: VOLUMES, input: '{"text": your words, "volume": one of inputs}' },
      { affordance: 'go', targets: inVehicle ? [] : rooms },
      { affordance: 'leave', targets: inVehicle ? ['here'] : [] },
      { affordance: 'wait', targets: ['self'] },
      { affordance: 'use', targets: use.things, inputs: use.actions },
      { affordance: 'hand', targets: held.length === 0 ? [] : others, inputs: held },
      { affordance: 'take', targets: place === undefined ? [] : world.looseIn(place) }
    ];
  },

  observe(world: SceneWorld, member: string, sense: string): Record<string, unknown> | undefined {
    return sense === 'read' || sense === 'surroundings' ? { sense: 'read', ...digest(world, member) } : undefined;
  },

  act(world: SceneWorld, member: string, verb: string, named: string, given?: unknown): ActOutcome {
    const granted = sceneVerbs.affordances(world, member).find(item => item.affordance === verb);
    if (granted === undefined) return deny('affordance_not_granted');
    let target = resolve(world, granted.targets, named);
    // A use action and a handed item travel as plain strings; resolve them like targets.
    const inputs = granted.inputs ?? [];
    // "use machine, tea" means get tea: an action may come without its make or get.
    let input = (verb === 'use' || verb === 'hand')
      ? resolve(world, inputs, given) ?? (verb === 'use' ? resolve(world, inputs, `get ${String(given)}`) ?? resolve(world, inputs, `make ${String(given)}`) : undefined) ?? given
      : given;
    if (target === undefined && verb === 'use') {
      // "use espresso" names the drink: staff make it at the counter, anyone gets it from the machine.
      const action = resolve(world, inputs, `make ${named}`) ?? resolve(world, inputs, `get ${named}`);
      if (action !== undefined) { target = action.startsWith('make ') ? 'counter' : 'machine'; input = action; }
    }
    if (target === undefined) return deny('target_not_granted');
    const place = world.placeOf(member);
    const who = world.name(member);
    let effect: string;
    let read: Record<string, unknown> | undefined;
    let heard: { who: string; band: string }[] | undefined;
    let seconds: number = SECONDS[verb as keyof typeof SECONDS] ?? 0;
    if (verb === 'read') {
      read = digest(world, member);
      effect = `${who} looks and listens.`;
    } else if (verb === 'say') {
      const words = spoken(input);
      if (words === undefined || !VOLUMES.includes(words.volume)) return deny('input_not_granted');
      if (words.volume === 'whisper' && target === 'everyone') return deny('whisper_needs_a_listener');
      const to = target === 'everyone' ? undefined : target;
      // The speaker sees who stands in its own place and how well they heard; listeners beyond stay unseen.
      seconds = speakingSeconds(words.text);
      heard = world.utter(member, words.text, words.volume as Volume, to).filter(entry => world.placeOf(entry.member) === place)
        .map(entry => ({ who: world.name(entry.member), band: entry.band }));
      effect = `${who} ${words.volume === 'normal' ? 'says' : `${words.volume}s`}${to === undefined ? '' : ` to ${world.name(to)}`}.`;
    } else if (verb === 'go' || verb === 'leave') {
      const to = verb === 'go' ? target : world.scene.places[place!]!.stop!;
      world.move(member, to);
      effect = `${who} ${verb === 'go' ? 'goes to' : 'gets off at'} the ${label(to)}.`;
    } else if (verb === 'wait') {
      effect = `${who} waits.`;
    } else if (verb === 'use') {
      const action = typeof input === 'string' ? input.trim() : '';
      if (!granted.inputs?.includes(action)) return deny('input_not_granted');
      if (target === 'counter' || target === 'machine') {
        const [kind, item] = action.split(' ') as [string, string | undefined];
        if (item === undefined || (target === 'counter') !== (kind === 'make')) return deny('input_not_granted');
        world.receive(member, item);
        seconds = thingOf(world, item)?.seconds ?? (kind === 'make' ? SECONDS.make : SECONDS.get);
        effect = `${who} ${kind === 'make' ? 'makes' : 'gets'} a ${label(item)}.`;
      } else {
        if (!CONSUME.includes(action)) return deny('input_not_granted');
        world.consume(member, target, thingOf(world, target)?.eases ?? 0);
        seconds = SECONDS.consume;
        effect = `${who} ${action === 'use' ? 'uses' : `${action}s`} the ${label(target)}.`;
      }
    } else if (verb === 'hand') {
      const thing = typeof input === 'string' ? input : '';
      if (!granted.inputs?.includes(thing)) return deny('input_not_granted');
      const stake = Object.entries(world.scene.stakes).find(([name, spec]) => spec.to === target && spec.players.includes(member) && spec.choice.includes(thing) && !world.choices.has(`${name}:${member}`));
      world.release(member, thing);
      if (stake !== undefined) {
        world.choices.set(`${stake[0]}:${member}`, thing);
        for (const note of stake[1].choice) world.release(member, note);
        effect = `${who} hands ${world.name(target)} a folded note.`;
      } else {
        world.receive(target, thing);
        effect = `${who} hands ${world.name(target)} the ${label(thing)}.`;
      }
    } else {
      world.pickUp(place!, target);
      world.receive(member, target);
      effect = `${who} takes the ${label(target)}.`;
    }
    if (verb === 'use' || verb === 'hand' || verb === 'take') world.record({ place: place!, kind: 'act', who: member, text: effect });
    const count = (receipts.get(world) ?? 0) + 1;
    receipts.set(world, count);
    const startedAt = world.second;
    // Doing takes real time: the clock moves on by this act's duration, so a quick exchange spans seconds.
    world.advance(seconds);
    return { disposition: 'queued', receipt_id: `scene-act-${world.day}-${count}`, apply_tick: startedAt, seconds, effect, ...(read === undefined ? {} : { read }), ...(heard === undefined ? {} : { heard }) };
  },

  situation(world: SceneWorld, member: string): string {
    const { place, spot } = placeSpec(world, member);
    const rules = spot?.bundles['room-with-rules'];
    const counter = spot?.bundles['counter-service'];
    const people = place === undefined ? [] : world.present(place).filter(other => other !== member)
      .map(other => `${world.name(other)}${counter?.staff.includes(other) ? ' (staff)' : ''}`);
    const things = [
      ...(counter === undefined ? [] : [`counter: ${Object.keys(counter.menu).map(label).join(', ')}${counter.staff.includes(member) ? '' : ' (staff make these; order by saying so)'}`]),
      ...(spot?.bundles.machine === undefined ? [] : [`machine: ${Object.keys(spot.bundles.machine.items).map(label).join(', ')}`]),
      ...(place === undefined ? [] : world.looseIn(place).map(label))
    ];
    const exits = sceneVerbs.affordances(world, member).filter(item => item.affordance === 'go' || item.affordance === 'leave').flatMap(item => item.targets);
    const none = (items: readonly string[]): string => items.length ? items.join('; ') : 'none';
    return [
      `You are ${place === undefined ? 'offstage' : `in the ${label(place)}${spot?.description === undefined ? '' : ` (${spot.description})`}`}.`,
      `Rules: ${none([...(rules?.rules ?? []), ...(rules?.notices ?? [])])}`,
      `People: ${none(people)}`,
      `Things: ${none(things)}`,
      `Holding: ${none(world.held(member).map(label))}`,
      `Exits: ${none(exits.map(label))}`
    ].join('\n');
  }
});
