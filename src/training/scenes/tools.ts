import type { SceneWorld } from './world.js';

export interface Affordance { readonly affordance: string; readonly targets: readonly string[]; readonly inputs?: readonly string[] }
export type ActOutcome =
  | { readonly disposition: 'queued'; readonly receipt_id: string; readonly apply_tick: number; readonly effect: string }
  | { readonly disposition: 'rejected_at_ingress'; readonly code: 'world_action_denied'; readonly reason: string };

/**
 * The swappable tool layer between a scene world and the world protocol. A
 * layer owns the verb list, what each verb can reach and what it does; the
 * world server and the harness only call these four functions.
 */
export interface SceneToolLayer {
  readonly id: string;
  readonly senses: readonly string[];
  readonly verbs: readonly string[];
  affordances(world: SceneWorld, member: string): Affordance[];
  observe(world: SceneWorld, member: string, sense: string): Record<string, unknown> | undefined;
  act(world: SceneWorld, member: string, verb: string, target: string, input?: unknown): ActOutcome;
}

const VERBS = Object.freeze(['speak', 'move', 'wait', 'board', 'leave', 'hand', 'take']);
const VOLUMES = Object.freeze(['whisper', 'say', 'shout']);

interface Reach { readonly thing: string; readonly from: 'counter' | 'shelf' | 'loose'; readonly eases: number }

/** Things a member can take where it stands: a counter only for its staff, a self-service shelf, loose objects. */
const reach = (world: SceneWorld, member: string): Reach[] => {
  const place = world.placeOf(member);
  if (place === undefined) return [];
  const has = world.scene.places[place]!.has;
  const found: Reach[] = [];
  if (has.counter?.staff.includes(member)) for (const thing of Object.keys(has.counter.items)) found.push({ thing, from: 'counter', eases: 0 });
  for (const [thing, spec] of Object.entries(has.self_service?.items ?? {})) found.push({ thing, from: 'shelf', eases: spec.eases });
  for (const thing of world.looseIn(place)) found.push({ thing, from: 'loose', eases: has.objects?.[thing]?.eases ?? 0 });
  return found;
};

const easesOf = (world: SceneWorld, thing: string): number => {
  for (const spot of Object.values(world.scene.places)) {
    const spec = spot.has.counter?.items[thing] ?? spot.has.self_service?.items[thing] ?? spot.has.objects?.[thing];
    if (spec !== undefined) return spec.eases;
  }
  return 0;
};

const spoken = (input: unknown): { text: string; volume: string } | undefined => {
  if (typeof input === 'string') return input.trim() === '' ? undefined : { text: input.trim(), volume: 'say' };
  if (typeof input !== 'object' || input === null) return undefined;
  const { text, volume } = input as { text?: unknown; volume?: unknown };
  if (typeof text !== 'string' || text.trim() === '') return undefined;
  return { text: text.trim(), volume: typeof volume === 'string' ? volume : 'say' };
};

const receipts = new WeakMap<SceneWorld, number>();

const deny = (reason: string): ActOutcome => ({ disposition: 'rejected_at_ingress', code: 'world_action_denied', reason });

/**
 * Version one of the fixed verb set: one listen sense that composes everything
 * audible or readable, and seven verbs whose list never changes turn to turn.
 * Places shape only the targets, through their capability bundles.
 */
export const sceneVerbsV1: SceneToolLayer = Object.freeze({
  id: 'scene.verbs.v1',
  senses: Object.freeze(['listen']),
  verbs: VERBS,

  affordances(world: SceneWorld, member: string): Affordance[] {
    const place = world.placeOf(member);
    const spot = place === undefined ? undefined : world.scene.places[place];
    const others = place === undefined ? [] : world.present(place).filter(other => other !== member);
    const rooms = Object.entries(world.scene.places).filter(([name, spec]) => spec.kind === 'room' && name !== place).map(([name]) => name);
    const held = world.held(member);
    return [
      { affordance: 'speak', targets: place === undefined ? [] : ['everyone', ...others], inputs: VOLUMES },
      { affordance: 'move', targets: spot?.kind === 'vehicle' ? [] : rooms },
      { affordance: 'wait', targets: ['self'] },
      { affordance: 'board', targets: Object.entries(world.scene.places).filter(([, spec]) => spec.kind === 'vehicle' && spec.stop === place).map(([name]) => name) },
      { affordance: 'leave', targets: spot?.kind === 'vehicle' ? [spot.stop!] : [] },
      { affordance: 'hand', targets: held.length === 0 ? [] : others, inputs: held },
      { affordance: 'take', targets: reach(world, member).map(item => item.thing) }
    ];
  },

  observe(world: SceneWorld, member: string, sense: string): Record<string, unknown> | undefined {
    if (sense !== 'listen' && sense !== 'surroundings') return undefined;
    const place = world.placeOf(member);
    const has = place === undefined ? {} : world.scene.places[place]!.has;
    const heard = world.log.filter(entry => world.perceives(member, entry)).slice(-10);
    return {
      sense: 'listen', clock: world.clock, place: place ?? null,
      present: place === undefined ? [] : world.present(place).filter(other => other !== member).map(other => world.name(other)),
      heard: heard.map(entry => ({ clock: entry.minute, who: entry.who === undefined ? null : world.name(entry.who), ...(entry.to === undefined ? {} : { whispered: true }), text: entry.text })),
      readable: [...(has.house_rules ?? []).map(rule => `House rule: ${rule}`), ...(has.notices ?? [])],
      within_reach: reach(world, member).map(item => item.thing),
      holding: world.held(member),
      tiredness: world.tirednessOf(member) ?? null
    };
  },

  act(world: SceneWorld, member: string, verb: string, target: string, input?: unknown): ActOutcome {
    const granted = sceneVerbsV1.affordances(world, member).find(item => item.affordance === verb);
    if (granted === undefined) return deny('affordance_not_granted');
    if (!granted.targets.includes(target)) return deny('target_not_granted');
    const place = world.placeOf(member);
    const who = world.name(member);
    let effect: string;
    if (verb === 'speak') {
      const words = spoken(input);
      if (words === undefined || !VOLUMES.includes(words.volume)) return deny('input_not_granted');
      if (words.volume === 'whisper' && target === 'everyone') return deny('whisper_needs_a_listener');
      const to = target === 'everyone' ? undefined : target;
      const text = to === undefined ? words.text : `(to ${world.name(to)}) ${words.text}`;
      world.record({ place: place!, kind: 'speech', who: member, ...(words.volume === 'whisper' ? { to } : {}), text });
      if (words.volume === 'shout') for (const near of world.scene.places[place!]!.near) world.record({ place: near, kind: 'speech', who: member, text: `(shouting from ${place}) ${words.text}` });
      effect = `${who} ${words.volume === 'say' ? 'says' : `${words.volume}s`}${to === undefined ? '' : ` to ${world.name(to)}`}.`;
    } else if (verb === 'move' || verb === 'board' || verb === 'leave') {
      world.move(member, target);
      effect = `${who} ${verb === 'move' ? 'goes to' : verb === 'board' ? 'boards' : 'gets off at'} ${target}.`;
    } else if (verb === 'wait') {
      effect = `${who} waits.`;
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
        world.receive(target, thing, easesOf(world, thing));
        effect = `${who} hands ${world.name(target)} the ${thing.replaceAll('-', ' ')}.`;
      }
    } else {
      const item = reach(world, member).find(candidate => candidate.thing === target)!;
      if (item.from === 'loose') world.pickUp(place!, target);
      world.receive(member, target, item.eases);
      effect = `${who} takes the ${target.replaceAll('-', ' ')}.`;
    }
    if (verb === 'hand' || verb === 'take') world.record({ place: place!, kind: 'act', who: member, text: effect });
    const count = (receipts.get(world) ?? 0) + 1;
    receipts.set(world, count);
    return { disposition: 'queued', receipt_id: `scene-act-${world.day}-${count}`, apply_tick: world.minute, effect };
  }
});
