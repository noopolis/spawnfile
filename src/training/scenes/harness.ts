import { sceneMinute, type SceneFile } from './language.js';
import { DIRECTOR_ID, voiceId, type SceneCast } from './cast.js';
import { directorPrompt, parseDirectorCue, type DirectorCue } from './director.js';
import { addTokens, NO_TOKENS, tokenTotal, type SceneTokens, type SceneTurnResult, type SceneWake } from './ports.js';
import { deliveryText, dreamText, seedText } from './prompts.js';
import { SceneWorld } from './world.js';
import type { SceneWorldServer, WorldActRecord } from './worldServer.js';

export type CueSource = 'director' | 'spontaneous' | 'silence' | 'schedule';
export type TurnRole = 'character' | 'voice' | 'director' | 'seed' | 'dream';
export type SceneRecord =
  | { type: 'scene_open'; day: number; scene: number; title: string; place: string; clock: string }
  | { type: 'cue'; scene: number | null; source: CueSource; member: string | null; problems: string[]; beat?: string; events?: DirectorCue['events'] }
  | { type: 'turn'; scene: number | null; day: number; role: TurnRole; member: string; agent: string; wake_id: string; turn_id?: string; formats?: readonly string[]; acts?: readonly { affordance: string; target: string; input?: unknown }[]; said?: readonly string[]; ok: boolean; error?: string; text: string; wake_text: string; tokens: SceneTokens; clock: string }
  | { type: 'scene_end'; scene: number; reason: string; turns: number; payoffs: Record<string, Record<string, number>> }
  | { type: 'stopped'; reason: string; tokens: number };

export interface HarnessOptions {
  readonly scene: SceneFile;
  readonly cast: SceneCast;
  readonly server: SceneWorldServer;
  readonly days: number;
  readonly seed: number;
  readonly maxTokens: number;
  readonly record: (entry: SceneRecord) => void;
}

/** Deterministic PRNG so spontaneous turns replay exactly from the seed. */
export const seededRandom = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
};

class BudgetExceeded extends Error {}

/** The words a turn said aloud through accepted say acts. */
export const saidIn = (acts: readonly WorldActRecord[]): string[] => acts.flatMap(act => {
  if (act.affordance !== 'say' || act.outcome.disposition !== 'queued') return [];
  const input = act.input as { text?: unknown } | string | undefined;
  const text = typeof input === 'string' ? input : typeof input?.text === 'string' ? input.text : '';
  return text.trim() === '' ? [] : [text.trim()];
});

/** Runs the scene's days: schedule, director cues, spontaneous turns, councils and nights. */
export class SceneHarness {
  private readonly random: () => number;
  private tokens: SceneTokens = NO_TOKENS;
  private wakes = 0;
  private sceneIndex = -1;
  private open: { place: string; turns: number; quiet: number } | undefined;
  private world!: SceneWorld;

  constructor(private readonly options: HarnessOptions) { this.random = seededRandom(options.seed); }

  get spent(): number { return tokenTotal(this.tokens); }

  async run(): Promise<'completed' | 'stopped_budget'> {
    try {
      for (let day = 0; day < this.options.days; day += 1) await this.runDay(day);
      return 'completed';
    } catch (error) {
      if (!(error instanceof BudgetExceeded)) throw error;
      this.options.record({ type: 'stopped', reason: 'token budget reached', tokens: this.spent });
      return 'stopped_budget';
    }
  }

  private async runDay(day: number): Promise<void> {
    const { scene } = this.options;
    this.world = new SceneWorld(scene, day);
    this.options.server.setWorld(this.world);
    if (day === 0) {
      for (const [member, spec] of Object.entries(scene.cast)) {
        if (spec.memories.length) await this.turn(member, member, 'seed', { kind: 'manual', from: 'self', text: seedText(spec.memories) }, false);
      }
    }
    while (this.world.minute < this.world.dayEnd) {
      const { wakes, opened } = this.world.due();
      for (const title of opened) await this.openScene(title);
      for (const wake of wakes) await this.character(wake.member, 'schedule', wake.reason === 'tired' ? 'You feel tired.' : undefined);
      if (this.open !== undefined) { await this.sceneTick(); continue; }
      const crowded = this.world.occupied().find(place => this.world.present(place).length >= 2);
      if (crowded !== undefined && wakes.length > 0) { await this.openScene(`${crowded} at ${this.world.clock.slice(11)}`, crowded); continue; }
      this.world.advance(Math.max(scene.clock.turn_minutes, this.idleUntil() - this.world.minute));
    }
    if (this.open !== undefined) this.closeScene('day ended');
    if (scene.clock.nights === 'dream') {
      for (const member of Object.keys(scene.cast)) {
        await this.turn(member, member, 'dream', { kind: 'dream', from: 'self', text: dreamText(this.world.clock) }, false);
      }
    }
  }

  /** The next minute anything can happen: a fixed schedule entry or someone tiring past a trigger. */
  private idleUntil(): number {
    const { scene } = this.options;
    let next = this.world.dayEnd;
    for (const entry of scene.schedule) {
      if (entry.at !== undefined) {
        const at = sceneMinute(scene, entry.at, this.world.day);
        if (at > this.world.minute && at < next) next = at;
      } else {
        for (const [member, spec] of Object.entries(scene.cast)) {
          const value = this.world.tirednessOf(member);
          if (value === undefined || value > entry.when!.above) continue;
          next = Math.min(next, this.world.minute + Math.ceil((entry.when!.above - value) / spec.needs.tiredness!.per_hour * 60) + 1);
        }
      }
    }
    return next;
  }

  private async openScene(title: string, place?: string): Promise<void> {
    if (this.open !== undefined) this.closeScene('next scene');
    const where = place ?? this.world.occupied().sort((a, b) => this.world.present(b).length - this.world.present(a).length)[0];
    if (where === undefined) return;
    await this.options.cast.fresh();
    this.sceneIndex += 1;
    this.open = { place: where, turns: 0, quiet: 0 };
    this.options.record({ type: 'scene_open', day: this.world.day, scene: this.sceneIndex, title, place: where, clock: this.world.clock });
  }

  private closeScene(reason: string): void {
    if (this.open === undefined) return;
    this.options.record({ type: 'scene_end', scene: this.sceneIndex, reason, turns: this.open.turns, payoffs: this.world.payoffs() });
    this.open = undefined;
  }

  private async sceneTick(): Promise<void> {
    const open = this.open!;
    const { scene } = this.options;
    const present = this.world.present(open.place);
    if (present.length === 0) { this.closeScene('place empty'); return; }
    if (open.turns >= scene.limits.scene_turns) { this.closeScene('turn cap'); return; }
    const rolled = present.find(member => this.random() < scene.cast[member]!.chance.spontaneous);
    const silent = open.quiet >= scene.limits.quiet_ticks ? present.find(member => this.random() < scene.cast[member]!.chance.on_silence) : undefined;
    let actor = rolled ?? silent;
    let inner = false;
    if (actor !== undefined) {
      this.options.record({ type: 'cue', scene: this.sceneIndex, source: rolled !== undefined ? 'spontaneous' : 'silence', member: actor, problems: [] });
    } else {
      const reply = await this.turn(DIRECTOR_ID, DIRECTOR_ID, 'director', { kind: 'manual', from: 'scene', text: directorPrompt(scene, this.world, { title: `scene ${this.sceneIndex}`, turns: open.turns, quiet: open.quiet }) }, false);
      const { cue, problems } = parseDirectorCue(scene, this.world, reply.text);
      for (const event of cue.events) this.world.addEvent(event.place, event.text);
      this.options.record({ type: 'cue', scene: this.sceneIndex, source: 'director', member: cue.next, problems, beat: cue.beat, events: cue.events });
      if (cue.end) { this.closeScene('director ended'); return; }
      actor = cue.next ?? undefined;
      inner = cue.inner;
    }
    if (actor === undefined) {
      open.quiet += 1;
      this.world.advance(scene.clock.turn_minutes);
      return;
    }
    const spoken = await this.character(actor, 'message', undefined, inner);
    open.turns += 1;
    open.quiet = spoken.trim() === '' ? open.quiet + 1 : 0;
    this.world.advance(scene.clock.turn_minutes);
  }

  /** One character turn, preceded by its inner council when it has a mind and the moment calls for one. */
  private async character(member: string, kind: 'message' | 'schedule', note: string | undefined, inner = false): Promise<string> {
    const { scene } = this.options;
    const place = this.world.placeOf(member) ?? 'offstage';
    const heard = this.world.perceive(member);
    const spec = scene.cast[member]!;
    let counsel: string | undefined;
    const mind = spec.mind === undefined ? undefined : scene.minds[spec.mind];
    const situation = this.options.server.tools.situation(this.world, member);
    if (mind !== undefined && (inner || this.random() < mind.council_chance)) counsel = await this.council(member, deliveryText(scene, place, this.world.clock, heard, note, situation));
    const text = deliveryText(scene, place, this.world.clock, heard, [note, counsel].filter(Boolean).join('\n\n') || undefined, situation);
    const before = this.options.server.acts.length;
    const result = await this.turn(member, member, 'character', { kind, from: kind === 'message' ? `#${place}` : 'clock', text }, true);
    if (result.ok) this.world.gesture(member, result.text);
    return saidIn(this.options.server.acts.slice(before)).join(' ');
  }

  private async council(member: string, situation: string): Promise<string> {
    const mind = this.options.scene.minds[this.options.scene.cast[member]!.mind!]!;
    const advisers = Object.keys(mind.voices).filter(voice => voice !== mind.integrator);
    const heard = await Promise.all(advisers.map(voice => this.turn(member, voiceId(member, voice), 'voice', { kind: 'message', from: `#${member}-council`, text: `${situation}\n\nCounsel ${this.options.scene.cast[member]!.name ?? member} on this moment.` }, false)));
    const lines = advisers.map((voice, index) => `${mind.voices[voice]!.name}: ${heard[index]!.text.trim()}`);
    const self = await this.turn(member, voiceId(member, mind.integrator), 'voice', { kind: 'message', from: `#${member}-council`, text: `${situation}\n\nThe council said:\n${lines.join('\n')}\n\nGuide the persona.` }, false);
    return [`#${member}-council`, ...lines, `${mind.voices[mind.integrator]!.name}: ${self.text.trim()}`].join('\n');
  }

  private async turn(member: string, agent: string, role: TurnRole, wake: Omit<SceneWake, 'id'>, bound: boolean): Promise<SceneTurnResult> {
    if (this.spent >= this.options.maxTokens) throw new BudgetExceeded();
    this.wakes += 1;
    const id = `${this.options.scene.scene}-d${this.world.day}-w${this.wakes}`;
    const event: SceneWake = bound
      ? { ...wake, id, kind: 'message', transportText: this.options.server.nudge(member, id), delivery: { eventId: id, sender: wake.from ?? 'scene', target: member, contextId: this.world.placeOf(member) ?? 'offstage' }, context: { roomId: this.world.placeOf(member) ?? 'offstage' } }
      : { ...wake, id };
    const before = this.options.server.acts.length;
    const result = await this.options.cast.wake(agent, event);
    this.tokens = addTokens(this.tokens, result.tokens);
    const mine = this.options.server.acts.slice(before).filter(act => act.decision_id === `decision-${id}`);
    const acts = mine.map(act => ({ affordance: act.affordance, target: act.target, ...(act.input === undefined ? {} : { input: act.input }) }));
    const said = saidIn(mine);
    this.options.record({ type: 'turn', scene: this.open === undefined ? null : this.sceneIndex, day: this.world.day, role, member, agent, wake_id: id, ...(result.turnId === undefined ? {} : { turn_id: result.turnId }), ...(result.formats === undefined ? {} : { formats: result.formats }), ...(acts.length ? { acts } : {}), ...(said.length ? { said } : {}), ok: result.ok, ...(result.error === undefined ? {} : { error: result.error }), text: result.text, wake_text: wake.text, tokens: result.tokens, clock: this.world.clock });
    return result;
  }
}
