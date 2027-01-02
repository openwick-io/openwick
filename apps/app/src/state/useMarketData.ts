import { useCallback, useEffect, useRef, useState } from 'react';
import type { Candle, Chart } from '@openwick/chart';
import { flushSync } from 'react-dom';
import { loadOlder, type OlderState } from './older';
import { fillMissed } from './missed';
import { timeSync } from './timeSync';
import {
  TIMEFRAME_MS,
  createFallbackProvider,
  createPrimaryProvider,
  createStreamingProvider,
  olderBars,
  type StreamStatus,
  type Timeframe,
} from '../data';

export type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; source: string; synthetic: boolean }
  | { status: 'error'; message: string };

const IDLE: OlderState = { loading: false, end: null };

/** How many bars to request at first; older ones follow when they are needed (Binance caps one request at 1000). `?bars=` overrides for demo. */
function historyLimit(demo: boolean): number {
  const q = new URLSearchParams(window.location.search).get('bars');
  const n = q ? Number(q) : NaN;
  if (demo && Number.isFinite(n) && n >= 10) return Math.min(50_000, Math.floor(n));
  return demo ? 1500 : 1000;
}

/**
 * Loads history for (symbol, timeframe), pushes it into the chart and keeps the last bar live
 * via the streaming provider. Candles live in a ref (the chart owns rendering); `version` bumps
 * at most every 400ms so React-side consumers (indicators, legend) can refresh.
 */
export function useMarketData(opts: {
  symbol: string;
  timeframe: Timeframe;
  demo: boolean;
  chart: Chart | null;
  /** Replay mode: ignore stream ticks (nothing is appended or drawn). History stays as loaded. */
  paused?: boolean;
  /** Every live bar update, after the candle array is updated (local alerts). */
  onTick?(
    symbol: string,
    tf: Timeframe,
    c: Candle,
    closed: boolean,
    candles: readonly Candle[],
  ): void;
}) {
  const { symbol, timeframe, demo, chart } = opts;
  const onTickRef = useRef(opts.onTick);
  onTickRef.current = opts.onTick;
  const pausedRef = useRef(opts.paused === true);
  pausedRef.current = opts.paused === true;
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [live, setLive] = useState<StreamStatus>('offline');
  const [version, setVersion] = useState(0);
  const [barCount, setBarCount] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  /** Counts how often missed bars were filled in. */
  const [filled, setFilled] = useState(0);
  const [older, setOlder] = useState<OlderState>(IDLE);
  const candlesRef = useRef<Candle[]>([]);
  /** The market on the chart. Loading the same one again keeps the price scale as the user set it. */
  const shownRef = useRef<string | null>(null);
  const bumpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleBump = useCallback(() => {
    if (bumpTimer.current) return;
    bumpTimer.current = setTimeout(() => {
      bumpTimer.current = null;
      setVersion((v) => v + 1);
    }, 400);
  }, []);

  useEffect(() => {
    setState((s) => (s.status === 'loading' ? s : { status: 'loading' }));
    setLive('offline');
    setOlder(IDLE);
    candlesRef.current = [];
    if (!chart) return;
    const ctrl = new AbortController();
    let unsubscribe: (() => void) | null = null;
    let stopOlder: (() => void) | null = null;
    let stopMissed: (() => void) | null = null;
    const req = { symbol, timeframe, limit: historyLimit(demo), signal: ctrl.signal };
    const provider = demo ? createFallbackProvider() : createPrimaryProvider();

    (async () => {
      try {
        const r = await provider.getKlines(req);
        if (ctrl.signal.aborted) return;
        if (r.candles.length === 0) throw new Error(`No data for ${symbol}`);
        candlesRef.current = r.candles.slice();
        if (shownRef.current !== symbol) chart.resetScales();
        shownRef.current = symbol;
        chart.setData(candlesRef.current, TIMEFRAME_MS[timeframe]);
        timeSync.loaded(chart);
        setState({ status: 'ready', source: r.source, synthetic: r.synthetic });
        setVersion((v) => v + 1);
        setBarCount(r.candles.length);
        stopOlder = loadOlder({
          chart,
          interval: TIMEFRAME_MS[timeframe],
          candles: () => candlesRef.current,
          size: olderBars(symbol),
          fetch: async (limit, before, signal) =>
            (await provider.getKlines({ symbol, timeframe, limit, before, signal })).candles,
          apply: (list) => {
            candlesRef.current = list.concat(candlesRef.current);
            chart.prepend(list);
            // At once: whatever counts the bars must agree with the chart in the next frame.
            flushSync(() => {
              setVersion((v) => v + 1);
              setBarCount(candlesRef.current.length);
            });
            timeSync.grown(chart);
          },
          paused: () => pausedRef.current,
          onState: setOlder,
        });
        const missed = fillMissed({
          interval: TIMEFRAME_MS[timeframe],
          candles: () => candlesRef.current,
          fetch: async (limit, signal) =>
            (await provider.getKlines({ symbol, timeframe, limit, signal })).candles,
          apply: (list) => {
            candlesRef.current = list;
            chart.fill(list);
            flushSync(() => {
              setVersion((v) => v + 1);
              setBarCount(list.length);
              setFilled((n) => n + 1);
            });
            timeSync.followed(chart);
          },
          reload: () => setReloadKey((k) => k + 1),
          paused: () => pausedRef.current,
        });
        stopMissed = missed.stop;
        /** Bars were thrown away in replay, or the connection was gone: what follows does not connect to the last bar. */
        let broken = false;
        let connected = false;
        const stream = createStreamingProvider(demo);
        unsubscribe = stream.subscribeKlines(
          symbol,
          timeframe,
          {
            onBar: (c, closed) => {
              if (pausedRef.current) {
                broken = !demo;
                return;
              }
              const arr = candlesRef.current;
              const last = arr[arr.length - 1];
              if (last && c.time < last.time) return;
              const hole = last && c.time > last.time + TIMEFRAME_MS[timeframe] * 1.5;
              if (last && !demo && (broken || hole)) {
                broken = false;
                missed.since(last.time);
              } else missed.resume();
              if (last && c.time === last.time) arr[arr.length - 1] = c;
              else {
                arr.push(c);
                setBarCount(arr.length);
              }
              chart.update(c);
              timeSync.followed(chart);
              onTickRef.current?.(symbol, timeframe, c, closed, arr);
              scheduleBump();
            },
            current: () => candlesRef.current[candlesRef.current.length - 1],
            onStatus: (s) => {
              setLive(s);
              if (s !== 'live') return;
              const last = candlesRef.current[candlesRef.current.length - 1];
              if (connected && last && !demo) missed.since(last.time);
              connected = true;
            },
          },
          r.candles[r.candles.length - 1],
        );
      } catch (e) {
        if (ctrl.signal.aborted) return;
        setState({ status: 'error', message: e instanceof Error ? e.message : String(e) });
      }
    })();

    return () => {
      ctrl.abort();
      stopOlder?.();
      stopMissed?.();
      timeSync.unloaded(chart);
      unsubscribe?.();
    };
  }, [chart, symbol, timeframe, demo, reloadKey, scheduleBump]);

  useEffect(
    () => () => {
      if (bumpTimer.current) clearTimeout(bumpTimer.current);
    },
    [],
  );

  return {
    state,
    live,
    version,
    barCount,
    older,
    filled,
    candlesRef,
    reload: () => setReloadKey((k) => k + 1),
  };
}
