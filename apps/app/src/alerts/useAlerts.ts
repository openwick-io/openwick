import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Candle, Chart, Drawing } from '@openwick/chart';
import { formatValue, pricePrecision } from '@openwick/chart';
import {
  createFallbackProvider,
  createPrimaryProvider,
  createStreamingProvider,
  displaySymbol,
  type Timeframe,
} from '../data';
import type { Toast } from '../components/Toasts';
import { drawingsName } from '../state/workspace';
import { notes } from '../sync/notes';
import { backgroundStore, useBackground } from './background';
import { AlertEngine } from './engine';
import { overlayLevels } from './evaluate';
import { beep, systemNotify } from './notify';
import { alertStore, useAlertStore } from './store';
import { conditionsOf, type Alert, type AlertCondition, type AlertFire } from './types';

/**
 * The chart feeds its own symbol to the engine. With the window closed to the tray the engine opens its own streams
 * for every symbol instead: the chart may be in replay or may have failed to load, which would silence its alerts.
 */
const chartFeed = (symbol: string, tf: Timeframe) =>
  backgroundStore.get().hidden ? null : { symbol, tf };

/**
 * Wires the alert store, the evaluation engine and the delivery channels to the app.
 * `chartTick` must be called from the chart's live data feed (see useMarketData).
 */
export function useAlerts(opts: {
  symbol: string;
  timeframe: Timeframe;
  demo: boolean;
  chart: Chart | null;
  drawings: Drawing[];
  toast(t: Omit<Toast, 'id'>): number;
  /** Panel currently visible: fires do not count as unseen. */
  panelOpen: boolean;
  onOpenPanel(): void;
}) {
  const { symbol, timeframe, demo, chart, drawings } = opts;
  const state = useAlertStore();
  const { hidden } = useBackground();
  const [unseen, setUnseen] = useState(0);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const engineRef = useRef<AlertEngine | null>(null);

  const deliver = useCallback((a: Alert, f: AlertFire) => {
    const o = optsRef.current;
    const prec = pricePrecision(f.price);
    alertStore.update(a.id, {
      lastFiredAt: f.time,
      fireCount: a.fireCount + 1,
      status: a.frequency === 'once' ? 'fired' : a.status,
    });
    alertStore.pushFire(f);
    const title = `${displaySymbol(a.symbol)} alert`;
    const body = `${f.text} @ ${formatValue(f.price, prec)}${f.message ? ` · ${f.message}` : ''}`;
    o.toast({ title, body, tone: 'neutral', testId: 'alert-toast', onClick: o.onOpenPanel });
    if (a.sound) beep();
    systemNotify(title, body);
    if (!o.panelOpen || backgroundStore.get().hidden) setUnseen((n) => n + 1);
  }, []);

  // Back from the tray with the panel open: the new fires are on screen.
  useEffect(() => {
    if (!hidden && opts.panelOpen) setUnseen(0);
  }, [hidden, opts.panelOpen]);

  // One engine per data mode (demo vs live).
  useEffect(() => {
    const engine = new AlertEngine({
      stream: createStreamingProvider(demo),
      provider: demo ? createFallbackProvider() : createPrimaryProvider(),
      getAlerts: () => alertStore.get().alerts,
      onFire: deliver,
      onExpire: (id) => alertStore.update(id, { status: 'expired' }),
    });
    engineRef.current = engine;
    engine.sync(chartFeed(optsRef.current.symbol, optsRef.current.timeframe));
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, [demo, deliver]);

  useEffect(() => {
    engineRef.current?.sync(chartFeed(symbol, timeframe));
  }, [state.alerts, symbol, timeframe, demo, hidden]);

  // Expiry also needs a clock when no data is flowing.
  useEffect(() => {
    const t = setInterval(() => engineRef.current?.sync(), 30_000);
    return () => clearInterval(t);
  }, []);

  // Keep drawing-based alerts in step with their drawing (anchors, extend flags).
  useEffect(() => {
    if (!drawings.length) return;
    const far = new Set(notes.get()?.far);
    alertStore.patchMany((a) => {
      if (a.symbol !== symbol) return null;
      let changed = false;
      const [condition, ...more] = conditionsOf(a).map((c) => {
        const d = c.kind === 'drawing' && drawings.find((x) => x.id === c.drawingId);
        // Moved on another device: the alert keeps its price until the drawing is moved here.
        if (c.kind !== 'drawing' || !d || far.has(`${drawingsName(symbol)}/${d.id}`)) return c;
        const same =
          JSON.stringify(d.points) === JSON.stringify(c.points) &&
          (d.extendLeft === true) === (c.extendLeft === true) &&
          (d.extendRight === true) === (c.extendRight === true);
        if (same) return c;
        changed = true;
        return {
          ...c,
          points: d.points,
          extendLeft: d.extendLeft === true,
          extendRight: d.extendRight === true,
        };
      }) as [AlertCondition, ...AlertCondition[]];
      return changed ? { ...a, condition, ...(more.length && { more }) } : null;
    });
  }, [drawings, symbol]);

  // Price lines with a bell tag on the chart.
  const lines = useMemo(
    () =>
      state.alerts
        .filter((a) => a.status === 'active' && a.symbol === symbol)
        .flatMap((a) => overlayLevels(a).map((price, i) => ({ id: `${a.id}:${i}`, price }))),
    [state.alerts, symbol],
  );
  useEffect(() => {
    chart?.setOverlayLines(lines.map((l) => ({ ...l, color: '#f5a524', icon: 'bell' as const })));
  }, [chart, lines]);

  const chartTick = useCallback(
    (sym: string, tf: Timeframe, c: Candle, closed: boolean, candles: readonly Candle[]) => {
      if (!backgroundStore.get().hidden) engineRef.current?.chartTick(sym, tf, c, closed, candles);
    },
    [],
  );

  return { state, unseen, clearUnseen: () => setUnseen(0), chartTick };
}
