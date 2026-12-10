import { sceneClockText, sceneMinute, type SceneEntry, type SceneFile } from './language.js';

export type WorldLogKind = 'speech' | 'act' | 'event' | 'arrive' | 'leave';
export interface WorldLogEntry {
  readonly minute: number;
  readonly place: string;
  readonly kind: WorldLogKind;
  readonly who?: string;
  /** Set on a whisper: only this member hears it. */
  readonly to?: string;
  readonly text: string;
}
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
  minute: number;

  constructor(readonly scene: SceneFile, readonly day: number) {
    this.minute = sceneMinute(scene, scene.clock.start.slice(11), day);
    for (const [member, spec] of Object.entries(scene.cast)) {
      if (spec.start !== undefined) this.positions.set(member, spec.start);
      if (spec.needs.tiredness !== undefined) this.tiredness.set(member, spec.needs.tiredness.start);
      this.cursors.set(member, 0);
      this.holdings.set(member, new Set());
    }
    for (const [place, spec] of Object.entries(scene.places)) this.loose.set(place, new Set(Object.keys(spec.bundles.objects ?? {})));
    for (const stake of Object.values(scene.stakes)) for (const player of stake.players) for (const note of stake.choice) this.holdings.get(player)!.add(note);
  }

  get clock(): string { return sceneClockText(this.scene, this.minute); }
  get dayEnd(): number { return sceneMinute(this.scene, this.scene.clock.day_end, this.day); }
  placeOf(member: string): string | undefined { return this.positions.get(member); }
  tirednessOf(member: string): number | undefined { return this.tiredness.get(member); }
  present(place: string): string[] { return [...this.positions].filter(([, at]) => at === place).map(([member]) => member).sort(); }
  occupied(): string[] { return [...new Set(this.positions.values())].sort(); }
  name(member: string): string { return this.scene.cast[member]?.name ?? member; }
  held(member: string): string[] { return [...this.holdings.get(member) ?? []].sort(); }
  looseIn(place: string): string[] { return [...this.loose.get(place) ?? []].sort(); }

  /** Moves the clock and lets tiredness rise. */
  advance(minutes: number): void {
    this.minute += minutes;
    for (const [member, value] of this.tiredness) {
      const rate = this.scene.cast[member]!.needs.tiredness!.per_hour;
      this.tiredness.set(member, Math.min(1, value + rate * minutes / 60));
    }
  }

  record(entry: Omit<WorldLogEntry, 'minute'>): void { this.log.push({ minute: this.minute, ...entry }); }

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

  /** Applies due schedule entries and need triggers; returns the wakes they ask for and the scene titles they open. */
  due(): { wakes: WakeRequest[]; opened: string[] } {
    const wakes: WakeRequest[] = [];
    const opened: string[] = [];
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

  private apply(entry: SceneEntry, wakes: WakeRequest[], opened: string[], that: string | undefined): void {
    if (entry.open !== undefined) for (const member of entry.with ?? []) this.move(member, entry.open);
    if (entry.arrive !== undefined) this.move(entry.arrive, entry.to);
    if (entry.leave !== undefined) this.move(entry.leave, undefined);
    if (entry.event !== undefined) this.record({ place: entry.event.place, kind: 'event', text: entry.event.text });
    if (entry.scene !== undefined) opened.push(entry.scene);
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

  /** Words said aloud in the speaker's place, outside the tool layer (tests and replays). */
  speak(member: string, text: string): void {
    const place = this.positions.get(member);
    if (place === undefined || text.trim() === '') return;
    this.record({ place, kind: 'speech', who: member, text: text.trim() });
    this.cursors.set(member, this.log.length);
  }

  /** Whether `member` can hear or see this entry from where it stands. */
  perceives(member: string, entry: WorldLogEntry): boolean {
    return entry.place === this.positions.get(member) && entry.who !== member && (entry.to === undefined || entry.to === member);
  }

  /** What this member perceived since its last turn, then marks it read. */
  perceive(member: string): WorldLogEntry[] {
    const from = this.cursors.get(member) ?? 0;
    this.cursors.set(member, this.log.length);
    return this.log.slice(from).filter(entry => this.perceives(member, entry));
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
