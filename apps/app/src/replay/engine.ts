import type { Candle } from '@openwick/chart';

/** Playback speeds in bars per second. `0` is the manual "bar by bar" mode: Play steps one bar. */
export const REPLAY_SPEEDS = [0, 1, 2, 5, 10, 25, 50] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];
export const DEFAULT_REPLAY_SPEED: ReplaySpeed = 1;

export function isReplaySpeed(v: unknown): v is ReplaySpeed {
  return typeof v === 'number' && (REPLAY_SPEEDS as readonly number[]).includes(v);
}

/** Index of the bar containing `time` (last candle starting at or before it); clamped into the data. */
export function indexAtTime(candles: readonly Candle[], time: number): number {
  if (candles.length === 0) return -1;
  let lo = 0;
  let hi = candles.length - 1;
  if (time <= (candles[0] as Candle).time) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((candles[mid] as Candle).time <= time) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** How many whole bars to advance after `dtMs`, carrying the fractional remainder in `acc`. */
export function advance(acc: number, dtMs: number, speed: number): { bars: number; acc: number } {
  if (speed <= 0 || dtMs <= 0) return { bars: 0, acc };
  const total = acc + (dtMs / 1000) * speed;
  const bars = Math.floor(total);
  return { bars, acc: total - bars };
}

export interface ReplayView {
  /** Index of the last visible candle. */
  cursor: number;
  /** Number of visible candles (`cursor + 1`). */
  count: number;
  total: number;
  playing: boolean;
  speed: ReplaySpeed;
  atEnd: boolean;
}

type Listener = (v: ReplayView) => void;

/**
 * Pure replay engine: owns a full history and a cursor, hands out only the visible prefix. No timers and no DOM:
 * the host calls `tick(dtMs)` while playing. Candles after the cursor are never exposed (`visible()` slices).
 */
export class ReplayEngine {
  private candles: readonly Candle[];
  private cursor: number;
  private playing = false;
  private speed: ReplaySpeed;
  private acc = 0;
  private cache: { cursor: number; slice: Candle[] } | null = null;
  private readonly listeners = new Set<Listener>();

  constructor(
    candles: readonly Candle[],
    startIndex?: number,
    speed: ReplaySpeed = DEFAULT_REPLAY_SPEED,
  ) {
    this.candles = candles;
    this.speed = speed;
    this.cursor = this.clamp(startIndex ?? candles.length - 1);
  }

  private clamp(i: number): number {
    if (this.candles.length === 0) return -1;
    return Math.max(0, Math.min(this.candles.length - 1, Math.floor(i)));
  }

  view(): ReplayView {
    return {
      cursor: this.cursor,
      count: this.cursor + 1,
      total: this.candles.length,
      playing: this.playing,
      speed: this.speed,
      atEnd: this.cursor >= this.candles.length - 1,
    };
  }

  /** The visible prefix. Same array instance until the cursor moves. */
  visible(): Candle[] {
    if (!this.cache || this.cache.cursor !== this.cursor)
      this.cache = { cursor: this.cursor, slice: this.candles.slice(0, this.cursor + 1) };
    return this.cache.slice;
  }

  /** Time of the last visible candle (the cut-off), or null for empty data. */
  cutoffTime(): number | null {
    return this.cursor >= 0 ? (this.candles[this.cursor] as Candle).time : null;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    const v = this.view();
    for (const fn of this.listeners) fn(v);
  }

  seek(index: number): void {
    const next = this.clamp(index);
    if (next === this.cursor) return;
    this.cursor = next;
    if (this.cursor >= this.candles.length - 1) this.playing = false;
    this.emit();
  }

  seekTime(time: number): void {
    this.seek(indexAtTime(this.candles, time));
  }

  /** Move by `n` bars (negative steps back). Pauses at the end. */
  step(n = 1): void {
    this.seek(this.cursor + n);
  }

  toEnd(): void {
    this.playing = false;
    if (this.cursor === this.candles.length - 1) this.emit();
    this.seek(this.candles.length - 1);
  }

  play(): void {
    if (this.cursor >= this.candles.length - 1) return;
    if (this.speed === 0) {
      this.step(1);
      return;
    }
    this.playing = true;
    this.acc = 0;
    this.emit();
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    this.emit();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  setSpeed(speed: ReplaySpeed): void {
    this.speed = speed;
    if (speed === 0) this.playing = false;
    this.acc = 0;
    this.emit();
  }

  /** Drive playback: advance by the bars `dtMs` of wall time is worth at the current speed. */
  tick(dtMs: number): void {
    if (!this.playing) return;
    const r = advance(this.acc, dtMs, this.speed);
    this.acc = r.acc;
    if (r.bars > 0) this.step(r.bars);
  }
}
