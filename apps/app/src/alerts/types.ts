import type { Anchor, DrawingType } from '@openwick/chart';
import type { Timeframe } from '../data';

export type CrossDir = 'up' | 'down' | 'either';

/** What an alert watches. Everything is evaluated locally against streamed data. */
export type AlertCondition =
  | { kind: 'cross'; level: number; dir: CrossDir }
  | { kind: 'range'; low: number; high: number; mode: 'enter' | 'exit' }
  | { kind: 'pctmove'; pct: number; minutes: number; dir: CrossDir }
  | {
      kind: 'drawing';
      drawingId: string;
      drawingType: DrawingType;
      /** Snapshot of the drawing's anchors (refreshed by the app when the drawing changes). */
      points: Anchor[];
      extendLeft?: boolean;
      extendRight?: boolean;
      /** `null` = the line itself, a number = that fib level. */
      level: number | null;
      dir: CrossDir;
    }
  | {
      kind: 'indicator';
      /** Built-in indicator id from @openwick/indicators (e.g. `rsi`). */
      indicator: string;
      params: Record<string, number | string>;
      output: string;
      op: 'above' | 'below';
      level: number;
    }
  | {
      kind: 'ma-cross';
      ma: 'ema' | 'sma';
      fast: number;
      slow: number;
      dir: 'up' | 'down' | 'either';
    };

export type AlertKind = AlertCondition['kind'];

/** `once` disables the alert after it fires, `every` fires on every new trigger, `bar-close` only evaluates on closed bars. */
export type AlertFrequency = 'once' | 'every' | 'bar-close';
export type AlertStatus = 'active' | 'paused' | 'fired' | 'expired';

export interface Alert {
  id: string;
  symbol: string;
  /** Bar timeframe for indicator alerts and `bar-close` frequency. */
  timeframe: Timeframe;
  condition: AlertCondition;
  frequency: AlertFrequency;
  /** Unix ms, null = never. */
  expiresAt: number | null;
  message: string;
  sound: boolean;
  status: AlertStatus;
  createdAt: number;
  lastFiredAt: number | null;
  fireCount: number;
}

export interface AlertFire {
  id: string;
  alertId: string;
  symbol: string;
  time: number;
  price: number;
  /** Human readable trigger description. */
  text: string;
  message: string;
}

/** Conditions that need closed bars (history) instead of ticks. */
export const isBarCondition = (c: AlertCondition): boolean =>
  c.kind === 'indicator' || c.kind === 'ma-cross';

/** Whether the alert is evaluated on closed bars only. */
export const isBarAlert = (a: Pick<Alert, 'condition' | 'frequency'>): boolean =>
  isBarCondition(a.condition) || a.frequency === 'bar-close';
