import { useCallback, useEffect, useRef, useState } from 'react';
import type { Candle, Chart } from '@openwick/chart';
import { timeSync } from './timeSync';
import {
  TIMEFRAME_MS,
  createFallbackProvider,
  createPrimaryProvider,
  createStreamingProvider,
  type StreamStatus,
  type Timeframe,
} from '../data';

export type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; source: string; synthetic: boolean }
  | { status: 'error'; message: string };

/** How many bars to request (Binance caps one request at 1000). `?bars=` overrides for demo. */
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
  const candlesRef = useRef<Candle[]>([]);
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
    candlesRef.current = [];
    if (!chart) return;
    const ctrl = new AbortController();
    let unsubscribe: (() => void) | null = null;
    const req = { symbol, timeframe, limit: historyLimit(demo), signal: ctrl.signal };
    const provider = demo ? createFallbackProvider() : createPrimaryProvider();

    (async () => {
      try {
        const r = await provider.getKlines(req);
        if (ctrl.signal.aborted) return;
        if (r.candles.length === 0) throw new Error(`No data for ${symbol}`);
        candlesRef.current = r.candles.slice();
        chart.setData(candlesRef.current, TIMEFRAME_MS[timeframe]);
        timeSync.loaded(chart);
        setState({ status: 'ready', source: r.source, synthetic: r.synthetic });
        setVersion((v) => v + 1);
        setBarCount(r.candles.length);
        const stream = createStreamingProvider(demo);
        unsubscribe = stream.subscribeKlines(
          symbol,
          timeframe,
          {
            onBar: (c, closed) => {
              if (pausedRef.current) return;
              const arr = candlesRef.current;
              const last = arr[arr.length - 1];
              if (last && c.time < last.time) return;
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
            onStatus: setLive,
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
    candlesRef,
    reload: () => setReloadKey((k) => k + 1),
  };
}
