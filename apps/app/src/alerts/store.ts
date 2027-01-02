import { useSyncExternalStore } from 'react';
import { isDrawingType } from '@openwick/chart';
import { readJson, writeJson } from '../lib/storage';
import { isTimeframe, normalizeSymbolId } from '../data';
import {
  MAX_CONDITIONS,
  fitsWithOthers,
  type Alert,
  type AlertCondition,
  type AlertFire,
  type AlertFrequency,
  type AlertStatus,
} from './types';

export const ALERTS_KEY = 'openwick.alerts.v1';
export const MAX_ALERTS = 200;
export const MAX_HISTORY = 200;

export interface AlertsState {
  alerts: Alert[];
  history: AlertFire[];
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const DIRS = ['up', 'down', 'either'];

export function sanitizeCondition(raw: unknown): AlertCondition | null {
  if (!isObj(raw)) return null;
  const dir = typeof raw.dir === 'string' && DIRS.includes(raw.dir) ? (raw.dir as 'up') : 'either';
  switch (raw.kind) {
    case 'cross':
      return fin(raw.level) ? { kind: 'cross', level: raw.level, dir } : null;
    case 'range':
      return fin(raw.low) && fin(raw.high) && raw.low <= raw.high
        ? {
            kind: 'range',
            low: raw.low,
            high: raw.high,
            mode: raw.mode === 'exit' ? 'exit' : 'enter',
          }
        : null;
    case 'pctmove':
      return fin(raw.pct) && raw.pct > 0 && fin(raw.minutes) && raw.minutes >= 1
        ? { kind: 'pctmove', pct: raw.pct, minutes: Math.min(1000, Math.round(raw.minutes)), dir }
        : null;
    case 'drawing': {
      if (typeof raw.drawingId !== 'string' || !isDrawingType(raw.drawingType)) return null;
      if (!Array.isArray(raw.points)) return null;
      const points = raw.points
        .filter(
          (p): p is { time: number; price: number } => isObj(p) && fin(p.time) && fin(p.price),
        )
        .map((p) => ({ time: p.time, price: p.price }))
        .slice(0, 8);
      if (points.length === 0) return null;
      return {
        kind: 'drawing',
        drawingId: raw.drawingId.slice(0, 64),
        drawingType: raw.drawingType,
        points,
        extendLeft: raw.extendLeft === true,
        extendRight: raw.extendRight === true,
        level: fin(raw.level) ? raw.level : null,
        dir,
      };
    }
    case 'indicator': {
      if (typeof raw.indicator !== 'string' || typeof raw.output !== 'string') return null;
      if (!fin(raw.level)) return null;
      const params: Record<string, number | string> = {};
      if (isObj(raw.params))
        for (const [k, v] of Object.entries(raw.params))
          if (fin(v) || typeof v === 'string') params[k.slice(0, 24)] = v;
      return {
        kind: 'indicator',
        indicator: raw.indicator.slice(0, 24),
        params,
        output: raw.output.slice(0, 24),
        op: raw.op === 'below' ? 'below' : 'above',
        level: raw.level,
      };
    }
    case 'ma-cross':
      return fin(raw.fast) && fin(raw.slow) && raw.fast >= 1 && raw.slow >= 1
        ? {
            kind: 'ma-cross',
            ma: raw.ma === 'sma' ? 'sma' : 'ema',
            fast: Math.round(raw.fast),
            slow: Math.round(raw.slow),
            dir,
          }
        : null;
    default:
      return null;
  }
}

/** Null when one of them is not valid. */
export function sanitizeMore(raw: unknown): AlertCondition[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length >= MAX_CONDITIONS) return null;
  const list = raw.map(sanitizeCondition);
  return list.every((c): c is AlertCondition => c !== null && fitsWithOthers(c)) ? list : null;
}

const FREQ: AlertFrequency[] = ['once', 'every', 'bar-close'];
const STATUS: AlertStatus[] = ['active', 'paused', 'fired', 'expired'];

export function sanitizeState(raw: unknown): AlertsState {
  const out: AlertsState = { alerts: [], history: [] };
  if (!isObj(raw)) return out;
  if (Array.isArray(raw.alerts))
    for (const v of raw.alerts) {
      if (!isObj(v) || typeof v.id !== 'string' || typeof v.symbol !== 'string') continue;
      const condition = sanitizeCondition(v.condition);
      const more = sanitizeMore(v.more);
      // Never with fewer conditions than it was made with.
      if (!condition || !more || (more.length && !fitsWithOthers(condition))) continue;
      out.alerts.push({
        id: v.id.slice(0, 64),
        // Plain legacy symbols migrate to `binance:SYMBOL`.
        symbol: (normalizeSymbolId(v.symbol) ?? v.symbol.toUpperCase()).slice(0, 40),
        timeframe: isTimeframe(v.timeframe) ? v.timeframe : '1m',
        condition,
        ...(more.length && { more }),
        frequency: FREQ.includes(v.frequency as AlertFrequency)
          ? (v.frequency as AlertFrequency)
          : 'once',
        expiresAt: fin(v.expiresAt) ? v.expiresAt : null,
        message: typeof v.message === 'string' ? v.message.slice(0, 200) : '',
        sound: v.sound !== false,
        status: STATUS.includes(v.status as AlertStatus) ? (v.status as AlertStatus) : 'active',
        createdAt: fin(v.createdAt) ? v.createdAt : 0,
        lastFiredAt: fin(v.lastFiredAt) ? v.lastFiredAt : null,
        fireCount: fin(v.fireCount) ? v.fireCount : 0,
      });
      if (out.alerts.length >= MAX_ALERTS) break;
    }
  if (Array.isArray(raw.history))
    for (const v of raw.history) {
      if (!isObj(v) || typeof v.id !== 'string' || typeof v.alertId !== 'string') continue;
      if (!fin(v.time) || !fin(v.price)) continue;
      out.history.push({
        id: v.id.slice(0, 64),
        alertId: v.alertId.slice(0, 64),
        symbol: String(v.symbol ?? '').slice(0, 40),
        time: v.time,
        price: v.price,
        text: String(v.text ?? '').slice(0, 400),
        message: String(v.message ?? '').slice(0, 200),
      });
      if (out.history.length >= MAX_HISTORY) break;
    }
  return out;
}

let counter = 0;
export function newAlertId(prefix = 'al'): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}-${Date.now().toString(36)}${counter.toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
}

export function createAlert(
  p: Partial<Alert> & Pick<Alert, 'symbol' | 'condition'>,
  now = Date.now(),
): Alert {
  return {
    id: newAlertId(),
    timeframe: '1m',
    frequency: 'once',
    expiresAt: null,
    message: '',
    sound: true,
    status: 'active',
    createdAt: now,
    lastFiredAt: null,
    fireCount: 0,
    ...p,
  };
}

type Listener = () => void;

/** Synchronous, observable alert store backed by localStorage (same pattern as scripts/store.ts). */
export class AlertStore {
  private state: AlertsState;
  private readonly listeners = new Set<Listener>();
  constructor(
    private readonly io: { load(): unknown; save(v: unknown): void } = {
      load: () => readJson<unknown>(ALERTS_KEY),
      save: (v) => writeJson(ALERTS_KEY, v),
    },
  ) {
    this.state = sanitizeState(io.load());
  }
  get = (): AlertsState => this.state;
  subscribe = (l: Listener): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  private set(next: AlertsState): void {
    this.state = next;
    this.io.save(next);
    for (const l of this.listeners) l();
  }
  add(a: Alert): void {
    this.set({ ...this.state, alerts: [a, ...this.state.alerts].slice(0, MAX_ALERTS) });
  }
  update(id: string, patch: Partial<Alert>): void {
    this.set({
      ...this.state,
      alerts: this.state.alerts.map((a) => (a.id === id ? { ...a, ...patch, id } : a)),
    });
  }
  /** Replace many alerts at once (one write). */
  patchMany(fn: (a: Alert) => Alert | null): void {
    let changed = false;
    const alerts = this.state.alerts.map((a) => {
      const n = fn(a);
      if (n && n !== a) changed = true;
      return n ?? a;
    });
    if (changed) this.set({ ...this.state, alerts });
  }
  remove(id: string): void {
    this.set({ ...this.state, alerts: this.state.alerts.filter((a) => a.id !== id) });
  }
  pushFire(f: AlertFire): void {
    this.set({ ...this.state, history: [f, ...this.state.history].slice(0, MAX_HISTORY) });
  }
  clearHistory(): void {
    this.set({ ...this.state, history: [] });
  }
}

export const alertStore = new AlertStore();

export function useAlertStore(): AlertsState {
  return useSyncExternalStore(alertStore.subscribe, alertStore.get);
}
