import type { SceneFile } from './language.js';
import { DIRECTOR_ID, voiceId, type SceneCast } from './cast.js';
import { directorPrompt, parseDirectorCue, parsePlan, planPrompt, type DirectorCue, type EpisodeBeat } from './director.js';
import { addTokens, NO_TOKENS, tokenTotal, type SceneTokens, type SceneTurnResult, type SceneWake } from './ports.js';
import { deliveryText, dreamText, seedText } from './prompts.js';
import { SceneWorld, type EpisodeOpening, type WakeRequest } from './world.js';
import type { SceneWorldServer, WorldActRecord } from './worldServer.js';

export type CueSource = 'director' | 'spontaneous' | 'silence' | 'schedule';
export type TurnRole = 'character' | 'voice' | 'director' | 'seed' | 'dream';
/** One run's record. Turns inside an episode carry its index; `clock` is story time to the second. */
export type SceneRecord =
  | { type: 'episode_open'; day: number; episode: number; title: string; place: string; clock: string; plan: readonly EpisodeBeat[] }
  | { type: 'cue'; episode: number | null; source: CueSource; member: string | null; problems: string[]; beat?: string; events?: DirectorCue['events']; moves?: DirectorCue['moves'] }
  | { type: 'turn'; episode: number | null; day: number; role: TurnRole; member: string; agent: string; wake_id: string; turn_id?: string; formats?: readonly string[]; acts?: readonly { affordance: string; target: string; input?: unknown }[]; said?: readonly string[]; present?: readonly string[]; ok: boolean; error?: string; text: string; wake_text: string; tokens: SceneTokens; clock: string }
  | { type: 'episode_end'; episode: number; reason: string; turns: number; clock: string; payoffs: Record<string, Record<string, number>> }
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

/** A reaction beat after a turn, and the bounds of a quiet gap, in seconds. */
const REACTION_SECONDS = 2;
const GAP_SECONDS: readonly [number, number] = [10, 40];

/**
 * Runs the scene's days as a series of short episodes at the moments the
 * schedule names. Story time moves with what happens: each act takes its real
 * duration, quiet gaps pass when nobody acts, and the clock jumps between episodes.
 */
export class SceneHarness {
  private readonly random: () => number;
  private tokens: SceneTokens = NO_TOKENS;
  private wakes = 0;
  private episodeIndex = -1;
  private open: { place: string; title: string; turns: number; quiet: number; end: number; plan: readonly EpisodeBeat[]; lastLine: string; emptyCued: boolean } | undefined;
  private readonly earlier: string[] = [];
  private readonly pending: EpisodeOpening[] = [];
  /** Wakes due at the moment an episode opens belong to that episode. */
  private carried: WakeRequest[] = [];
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
    while (this.world.second < this.world.dayEnd) {
      // Between episodes the day runs offscreen: arrivals and events still happen, wakes do not.
      const { opened, wakes } = this.world.due();
      this.pending.push(...opened);
      if (opened.length) this.carried = wakes;
      while (this.pending.length) await this.runEpisode(this.pending.shift()!);
      const next = this.nextMoment();
      if (next === undefined) break;
      this.world.advance(next - this.world.second);
    }
    if (scene.clock.nights === 'dream') {
      for (const member of Object.keys(scene.cast)) {
        await this.turn(member, member, 'dream', { kind: 'dream', from: 'self', text: dreamText(this.world.clock) }, false);
      }
    }
  }

  /** The next second a fixed schedule entry falls due today, if any is left before the day ends. */
  private nextMoment(): number | undefined {
    const upcoming = this.world.upcoming().filter(at => at > this.world.second && at < this.world.dayEnd);
    return upcoming.length ? Math.min(...upcoming) : undefined;
  }

  private async runEpisode(opening: EpisodeOpening): Promise<void> {
    const { scene } = this.options;
    const place = opening.place ?? this.world.occupied().sort((a, b) => this.world.present(b).length - this.world.present(a).length)[0];
    if (place === undefined) return;
    await this.options.cast.fresh();
    this.episodeIndex += 1;
    const minutes = scene.clock.episode_minutes;
    this.open = { place, title: opening.title, turns: 0, quiet: 0, end: this.world.second + minutes * 60, plan: [], lastLine: '', emptyCued: false };
    const clock = this.world.clock;
    const reply = await this.turn(DIRECTOR_ID, DIRECTOR_ID, 'director', { kind: 'manual', from: 'scene', text: planPrompt(scene, this.world, { title: opening.title, minutes, earlier: this.earlier }) }, false);
    this.open.plan = parsePlan(reply.text);
    this.options.record({ type: 'episode_open', day: this.world.day, episode: this.episodeIndex, title: opening.title, place, clock, plan: this.open.plan });
    let reason = 'time up';
    while (this.world.second < this.open.end) {
      const { wakes, opened } = this.world.due();
      this.pending.push(...opened);
      wakes.unshift(...this.carried.splice(0));
      for (const wake of wakes) await this.character(wake.member, 'schedule', wake.reason === 'tired' ? 'You feel tired.' : undefined);
      const step = await this.episodeStep();
      if (step !== undefined) { reason = step; break; }
    }
    const open = this.open;
    this.options.record({ type: 'episode_end', episode: this.episodeIndex, reason, turns: open.turns, clock: this.world.clock, payoffs: this.world.payoffs() });
    this.earlier.push(`- ${open.title}: ${open.plan.find(beat => beat.beat === 'button')?.aim || 'no button planned'}${open.lastLine ? ` (last line: ${open.lastLine.slice(0, 160)})` : ''}`);
    if (this.earlier.length > 6) this.earlier.shift();
    this.open = undefined;
  }

  /** One step of an episode: someone acts, or a quiet gap passes. Returns why the episode ends, if it does. */
  private async episodeStep(): Promise<string | undefined> {
    const open = this.open!;
    const { scene } = this.options;
    const present = this.world.present(open.place);
    // An empty place gets one director cue to bring someone in through a real arrival; still empty after it, the episode ends.
    if (present.length === 0 && open.emptyCued) return 'place empty';
    open.emptyCued = present.length === 0;
    if (open.turns >= scene.limits.episode_turns) return 'turn cap';
    const rolled = present.find(member => this.random() < scene.cast[member]!.chance.spontaneous);
    const silent = open.quiet >= scene.limits.quiet_ticks ? present.find(member => this.random() < scene.cast[member]!.chance.on_silence) : undefined;
    let actor = rolled ?? silent;
    let inner = false;
    if (actor !== undefined) {
      this.options.record({ type: 'cue', episode: this.episodeIndex, source: rolled !== undefined ? 'spontaneous' : 'silence', member: actor, problems: [] });
    } else {
      const context = { title: open.title, turns: open.turns, quiet: open.quiet, secondsLeft: open.end - this.world.second, plan: open.plan, earlier: this.earlier };
      const reply = await this.turn(DIRECTOR_ID, DIRECTOR_ID, 'director', { kind: 'manual', from: 'scene', text: directorPrompt(scene, this.world, context) }, false);
      const { cue, problems } = parseDirectorCue(scene, this.world, reply.text);
      for (const move of cue.moves) this.world.move(move.member, move.to ?? undefined);
      for (const event of cue.events) this.world.addEvent(event.place, event.text);
      this.options.record({ type: 'cue', episode: this.episodeIndex, source: 'director', member: cue.next, problems, beat: cue.beat, events: cue.events, moves: cue.moves });
      if (cue.end) return 'button';
      actor = cue.next ?? undefined;
      inner = cue.inner;
    }
    if (actor === undefined) {
      open.quiet += 1;
      const [low, high] = GAP_SECONDS;
      this.world.advance(Math.min(open.end - this.world.second, Math.round(low + this.random() * (high - low))));
      return undefined;
    }
    const spoken = await this.character(actor, 'message', undefined, inner);
    open.turns += 1;
    open.quiet = spoken.trim() === '' ? open.quiet + 1 : 0;
    if (spoken.trim() !== '') open.lastLine = `${this.world.name(actor)}: ${spoken.trim()}`;
    this.world.advance(REACTION_SECONDS);
    return undefined;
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
    const clock = this.world.clock;
    const where = this.world.placeOf(member);
    const present = bound && where !== undefined ? this.world.present(where).filter(other => other !== member) : undefined;
    const before = this.options.server.acts.length;
    const result = await this.options.cast.wake(agent, event);
    this.tokens = addTokens(this.tokens, result.tokens);
    const mine = this.options.server.acts.slice(before).filter(act => act.decision_id === `decision-${id}`);
    const acts = mine.map(act => ({ affordance: act.affordance, target: act.target, ...(act.input === undefined ? {} : { input: act.input }) }));
    const said = saidIn(mine);
    this.options.record({ type: 'turn', episode: this.open === undefined ? null : this.episodeIndex, day: this.world.day, role, member, agent, wake_id: id, ...(present === undefined ? {} : { present }), ...(result.turnId === undefined ? {} : { turn_id: result.turnId }), ...(result.formats === undefined ? {} : { formats: result.formats }), ...(acts.length ? { acts } : {}), ...(said.length ? { said } : {}), ok: result.ok, ...(result.error === undefined ? {} : { error: result.error }), text: result.text, wake_text: wake.text, tokens: result.tokens, clock });
    return result;
  }
}
