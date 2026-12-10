import { bandFor, distance, maskWords, quietAt, VOICE_METRES, type Band, type Volume } from './hearing.js';
import { sceneClockText, sceneMinute, type SceneEntry, type SceneFile } from './language.js';

export type WorldLogKind = 'speech' | 'act' | 'event' | 'arrive' | 'leave';
export interface WorldLogEntry {
  /** Story time in seconds; `minute` is the same moment rounded down. */
  readonly second: number;
  readonly minute: number;
  readonly place: string;
  readonly kind: WorldLogKind;
  readonly who?: string;
  /** Who the words were addressed to. */
  readonly to?: string;
  readonly text: string;
  /** On speech: each listener's band and distance over reach, fixed when spoken. */
  readonly heard?: Readonly<Record<string, { readonly band: Band; readonly ratio: number }>>;
  readonly volume?: Volume;
}
/** An episode a schedule entry opens, with the place it starts in when the entry names one. */
export interface EpisodeOpening { readonly title: string; readonly place?: string }
export interface WakeRequest { readonly member: string; readonly kind: 'schedule' | 'manual'; readonly reason: string }

/**
 * The scene's small world state: clock, positions, tiredness, held things, the
 * schedule and everything perceivable. Verbs live in the tool layer; this class
 * only offers the primitives they compose.
 */
export class SceneWorld {
  readonly log: WorldLogEntry[] = [];
  readonly choices = new Map<string, string>();
  private readonly positions = new Map<string, string>();
  private readonly tiredness = new Map<string, number>();
  private readonly holdings = new Map<string, Set<string>>();
  private readonly loose = new Map<string, Set<string>>();
  private readonly cursors = new Map<string, number>();
  private readonly fired = new Set<string>();
  private readonly cooled = new Map<string, number>();
  second: number;

  constructor(readonly scene: SceneFile, readonly day: number) {
    this.second = sceneMinute(scene, scene.clock.start.slice(11), day) * 60;
    for (const [member, spec] of Object.entries(scene.cast)) {
      if (spec.start !== undefined) this.positions.set(member, spec.start);
      if (spec.needs.tiredness !== undefined) this.tiredness.set(member, spec.needs.tiredness.start);
      this.cursors.set(member, 0);
      this.holdings.set(member, new Set());
    }
    for (const [place, spec] of Object.entries(scene.places)) this.loose.set(place, new Set(Object.keys(spec.bundles.objects ?? {})));
    for (const stake of Object.values(scene.stakes)) for (const player of stake.players) for (const note of stake.choice) this.holdings.get(player)!.add(note);
  }

  get minute(): number { return Math.floor(this.second / 60); }
  get clock(): string { return sceneClockText(this.scene, this.second); }
  /** End of the day, in seconds. */
  get dayEnd(): number { return sceneMinute(this.scene, this.scene.clock.day_end, this.day) * 60; }
  placeOf(member: string): string | undefined { return this.positions.get(member); }
  tirednessOf(member: string): number | undefined { return this.tiredness.get(member); }
  present(place: string): string[] { return [...this.positions].filter(([, at]) => at === place).map(([member]) => member).sort(); }
  occupied(): string[] { return [...new Set(this.positions.values())].sort(); }
  name(member: string): string { return this.scene.cast[member]?.name ?? member; }
  held(member: string): string[] { return [...this.holdings.get(member) ?? []].sort(); }
  looseIn(place: string): string[] { return [...this.loose.get(place) ?? []].sort(); }

  /** Moves the clock by real seconds and lets tiredness rise. */
  advance(seconds: number): void {
    if (seconds <= 0) return;
    this.second += seconds;
    for (const [member, value] of this.tiredness) {
      const rate = this.scene.cast[member]!.needs.tiredness!.per_hour;
      this.tiredness.set(member, Math.min(1, value + rate * seconds / 3600));
    }
  }

  record(entry: Omit<WorldLogEntry, 'minute' | 'second'>): void { this.log.push({ second: this.second, minute: this.minute, ...entry }); }

  move(member: string, place: string | undefined): void {
    const from = this.positions.get(member);
    if (from === place) return;
    if (from !== undefined) this.record({ place: from, kind: 'leave', who: member, text: `${this.name(member)} leaves.` });
    if (place === undefined) { this.positions.delete(member); return; }
    this.positions.set(member, place);
    this.cursors.set(member, this.log.length);
    this.record({ place, kind: 'arrive', who: member, text: `${this.name(member)} arrives.` });
  }

  receive(member: string, thing: string): void { this.holdings.get(member)?.add(thing); }

  /** Uses up a held thing; one that eases tiredness lowers it. */
  consume(member: string, thing: string, eases: number): boolean {
    if (!this.release(member, thing)) return false;
    const level = this.tiredness.get(member);
    if (level !== undefined) this.tiredness.set(member, Math.max(0, level - eases));
    return true;
  }

  release(member: string, thing: string): boolean { return this.holdings.get(member)?.delete(thing) ?? false; }
  pickUp(place: string, thing: string): boolean { return this.loose.get(place)?.delete(thing) ?? false; }

  /** Seconds of today's fixed schedule entries that have not fired yet. */
  upcoming(): number[] {
    return this.scene.schedule.flatMap((entry, index) => {
      if (entry.at === undefined || this.fired.has(`${this.day}:${index}`)) return [];
      const at = sceneMinute(this.scene, entry.at, this.day);
      return entry.at.includes(' ') && Math.floor(at / 1440) !== this.day ? [] : [at * 60];
    });
  }

  /** Applies due schedule entries and need triggers; returns the wakes they ask for and the episodes they open. */
  due(): { wakes: WakeRequest[]; opened: EpisodeOpening[] } {
    const wakes: WakeRequest[] = [];
    const opened: EpisodeOpening[] = [];
    this.scene.schedule.forEach((entry, index) => {
      if (entry.at !== undefined) {
        const key = `${this.day}:${index}`;
        const at = sceneMinute(this.scene, entry.at, this.day);
        if (this.fired.has(key) || at > this.minute || (entry.at.includes(' ') && Math.floor(at / 1440) !== this.day)) return;
        this.fired.add(key);
        this.apply(entry, wakes, opened, undefined);
        return;
      }
      for (const [member, value] of this.tiredness) {
        const cooldown = this.cooled.get(`${index}:${member}`) ?? -Infinity;
        if (value > entry.when!.above && this.minute - cooldown >= 60) {
          this.cooled.set(`${index}:${member}`, this.minute);
          this.apply(entry, wakes, opened, member);
        }
      }
    });
    return { wakes, opened };
  }

  private apply(entry: SceneEntry, wakes: WakeRequest[], opened: EpisodeOpening[], that: string | undefined): void {
    if (entry.open !== undefined) for (const member of entry.with ?? []) this.move(member, entry.open);
    if (entry.arrive !== undefined) this.move(entry.arrive, entry.to);
    if (entry.leave !== undefined) this.move(entry.leave, undefined);
    if (entry.event !== undefined) this.record({ place: entry.event.place, kind: 'event', text: entry.event.text });
    if (entry.episode !== undefined) opened.push({ title: entry.episode, place: entry.open ?? entry.to ?? entry.event?.place });
    const targets = entry.wake === 'that' ? (that === undefined ? [] : [that]) : entry.wake ?? [];
    for (const member of targets) wakes.push({ member, kind: entry.kind, reason: that === undefined ? 'schedule' : 'tired' });
  }

  /** A physical event the director adds; it is perceivable only in its place. */
  addEvent(place: string, text: string): void { this.record({ place, kind: 'event', text }); }

  /** A turn's closing line: a gesture or expression anyone in the place can see. */
  gesture(member: string, text: string): void {
    const place = this.positions.get(member);
    const line = text.trim().replace(/\s+/gu, ' ').replace(/[.]+$/u, '');
    if (place === undefined || line === '') return;
    this.record({ place, kind: 'act', who: member, text: `${this.name(member)} ${line}.` });
  }

  /** Words spoken where the speaker stands; every listener in range gets a band, fixed now. Returns the listeners. */
  utter(member: string, text: string, volume: Volume = 'normal', to?: string): { member: string; band: Band }[] {
    const place = this.positions.get(member);
    if (place === undefined || text.trim() === '') return [];
    const heard: Record<string, { band: Band; ratio: number }> = {};
    for (const [listener, at] of this.positions) {
      const metres = listener === member ? undefined : distance(this.scene, place, at, listener === to);
      if (metres === undefined) continue;
      const voices = new Set(this.log.filter(entry => entry.kind === 'speech' && entry.place === at && entry.second >= this.second - 60
        && entry.who !== member && entry.who !== listener).map(entry => entry.who)).size;
      const reach = VOICE_METRES[volume] * quietAt(this.scene, at, voices);
      const band = bandFor(metres, reach);
      if (band !== undefined) heard[listener] = { band, ratio: metres / reach };
    }
    this.record({ place, kind: 'speech', who: member, ...(to === undefined ? {} : { to }), text: text.trim(), heard, volume });
    this.cursors.set(member, this.log.length);
    return Object.entries(heard).map(([listener, { band }]) => ({ member: listener, band }));
  }

  /** Words said aloud at normal volume, outside the tool layer (tests and replays). */
  speak(member: string, text: string): void { this.utter(member, text); }

  /** Whether `member` can hear or see this entry from where it stands. */
  perceives(member: string, entry: WorldLogEntry): boolean {
    if (entry.heard !== undefined) return entry.heard[member] !== undefined;
    return entry.place === this.positions.get(member) && entry.who !== member;
  }

  /** The entry as this member perceives it: every word when clear, some words when partial, a gist line beyond. */
  view(member: string, entry: WorldLogEntry): WorldLogEntry {
    const heard = entry.heard?.[member];
    if (heard === undefined || entry.who === undefined) return entry;
    const here = entry.place === this.positions.get(member);
    const to = entry.to === undefined ? '' : entry.to === member ? ' to you' : ` to ${this.name(entry.to)}`;
    const speaker = here || this.scene.cast[member]?.relations[entry.who] !== undefined ? this.name(entry.who) : undefined;
    const where = entry.place.replaceAll('-', ' ');
    const { second, minute, place } = entry;
    if (heard.band === 'clear') return { second, minute, place, kind: 'speech', who: entry.who, text: to === '' ? entry.text : `(${to.trim()}) ${entry.text}` };
    if (heard.band === 'partial') {
      const words = maskWords(entry.text, heard.ratio, `${this.scene.scene}:${this.log.indexOf(entry)}:${member}`);
      return speaker === undefined ? { second, minute, place, kind: 'event', text: `Someone in the ${where}: "${words}"` } : { second, minute, place, kind: 'speech', who: entry.who, text: words };
    }
    const verb = entry.volume === 'whisper' ? 'whispers' : entry.volume === 'shout' ? 'shouts' : 'talks';
    return { second, minute, place, kind: 'event', text: here ? `${speaker} ${verb}${to}, too low to catch.` : `${speaker ?? 'Someone'} ${verb} in the ${where}.` };
  }

  /** What this member perceived since its last turn, as it perceived it, then marks it read. */
  perceive(member: string): WorldLogEntry[] {
    const from = this.cursors.get(member) ?? 0;
    this.cursors.set(member, this.log.length);
    return this.log.slice(from).filter(entry => this.perceives(member, entry)).map(entry => this.view(member, entry));
  }

  /** Payoffs of every stake whose players have both chosen. */
  payoffs(): Record<string, Record<string, number>> {
    const result: Record<string, Record<string, number>> = {};
    for (const [name, stake] of Object.entries(this.scene.stakes)) {
      const [left, right] = stake.players.map(player => this.choices.get(`${name}:${player}`));
      if (left === undefined || right === undefined) continue;
      const pair = stake.payoff[`${left}/${right}`]!;
      result[name] = { [stake.players[0]]: pair[0], [stake.players[1]]: pair[1] };
    }
    return result;
  }
}
