import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { Candle, Marker } from '@openwick/chart';
import type { FeedItem, MarketplaceClient, SignalEvent, SignalStreamStatus, User } from '../market';
import type { AuthState } from '../market/auth';
import { buildMarketStudies, type ComputedStudy } from '../studies/build';
import type { RunResult } from '../market/types';

export type MarketState =
  | { status: 'off' }
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'ready'; user: User; /** Profile picture (`data:`), once loaded. */ picture?: string }
  | { status: 'error'; message: string };

/** Summary for the UI, driven by the AuthSession (when there is one) and the marketplace state. */
export type MarketPhase = 'connected' | 'signed-out' | 'refreshing' | 'loading' | 'error';

export function marketPhase(state: MarketState, auth?: AuthState | null): MarketPhase {
  if (auth?.status === 'refreshing') return 'refreshing';
  if (auth?.status === 'error' || state.status === 'error') return 'error';
  if (state.status === 'ready') return 'connected';
  if (state.status === 'loading' || auth?.status === 'signing-in') return 'loading';
  return 'signed-out';
}

const MAX_LOG = 300;

export function signalToMarker(s: SignalEvent): Marker {
  return {
    id: `sig-${s.id}`,
    time: s.bar_time,
    side: s.side,
    price: s.price,
    stop: s.stop_loss,
    target: s.take_profit,
    label: s.listing_title,
    text: s.note || undefined,
  };
}

/**
 * Marketplace integration state. Every call is guarded: failures surface as a status message
 * and never affect the charting core.
 */
export function useMarketplace(opts: {
  client: MarketplaceClient | null;
  symbol: string;
  timeframe: string;
  enabled: Record<string, boolean>;
  candlesRef: MutableRefObject<Candle[]>;
  /** Bumps when the bar count changes (new bar) or data reloads. */
  barCount: number;
  dataVersion: number;
  onSignal?: (s: SignalEvent) => void;
  /** State of the AuthSession, if the app has one (not in mock/embedded mode). */
  auth?: AuthState | null;
}) {
  const { client, symbol, timeframe, enabled, candlesRef, barCount, dataVersion } = opts;
  /** Older bars in front change `start`, new ones `newest`. */
  const start = candlesRef.current[0]?.time;
  const newest = candlesRef.current.at(-1)?.time;
  const [state, setState] = useState<MarketState>({ status: client ? 'loading' : 'off' });
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [log, setLog] = useState<SignalEvent[]>([]);
  const [history, setHistory] = useState<SignalEvent[]>([]);
  const [series, setSeries] = useState<Record<string, RunResult>>({});
  const [stream, setStream] = useState<SignalStreamStatus>('closed');
  const [reload, setReload] = useState(0);
  const onSignal = useRef(opts.onSignal);
  onSignal.current = opts.onSignal;

  // who am I + feed
  useEffect(() => {
    if (!client) {
      setState({ status: 'off' });
      setFeed([]);
      return;
    }
    const ctrl = new AbortController();
    setState({ status: 'loading' });
    (async () => {
      try {
        const user = await client.me(ctrl.signal);
        if (!user) {
          setState({ status: 'signed-out' });
          return;
        }
        setState({ status: 'ready', user });
        // On its own: without a picture the initials stay.
        if (user.avatar_url)
          void client.picture(ctrl.signal).then(
            (picture) => {
              if (picture && !ctrl.signal.aborted)
                setState((s) => (s.status === 'ready' ? { ...s, picture } : s));
            },
            () => {},
          );
        setFeed(await client.feed(ctrl.signal));
      } catch (e) {
        if (ctrl.signal.aborted) return;
        setState({ status: 'error', message: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => ctrl.abort();
  }, [client, reload]);

  const ready = state.status === 'ready';

  // live signal stream
  useEffect(() => {
    if (!client || !ready) return;
    const stop = client.streamSignals((e) => {
      setLog((l) => [e, ...l.filter((x) => x.id !== e.id)].slice(0, MAX_LOG));
      onSignal.current?.(e);
    }, setStream);
    return () => {
      stop();
      setStream('closed');
    };
  }, [client, ready]);

  const strategyIds = useMemo(
    () =>
      feed
        .filter((f) => f.kind === 'strategy' && enabled[f.listing.id] !== false)
        .map((f) => f.listing.id)
        .join(','),
    [feed, enabled],
  );
  const indicatorIds = useMemo(
    () =>
      feed
        .filter((f) => f.kind === 'indicator' && enabled[f.listing.id] === true)
        .map((f) => f.listing.id)
        .join(','),
    [feed, enabled],
  );

  // signal history for the current symbol (enabled strategies)
  useEffect(() => {
    if (!client || !ready || !strategyIds || dataVersion === 0) {
      setHistory([]);
      return;
    }
    const ctrl = new AbortController();
    (async () => {
      const out: SignalEvent[] = [];
      for (const id of strategyIds.split(',')) {
        try {
          out.push(...(await client.listingSignals(id, { symbol, limit: 300 }, ctrl.signal)));
        } catch {
          /* one listing failing must not hide the others */
        }
      }
      if (!ctrl.signal.aborted) setHistory(out);
    })();
    return () => ctrl.abort();
    // dataVersion only matters for the first load (0 → 1); avoid refetching on every tick
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, ready, strategyIds, symbol, timeframe, dataVersion === 0]);

  // indicator series (refetch on new bars)
  useEffect(() => {
    if (!client || !ready || !indicatorIds || barCount === 0) {
      setSeries({});
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      const next: Record<string, RunResult> = {};
      for (const id of indicatorIds.split(',')) {
        try {
          next[id] = await client.series(
            id,
            { symbol, interval: timeframe, limit: 1000 },
            ctrl.signal,
          );
        } catch {
          /* skip */
        }
      }
      if (!ctrl.signal.aborted) setSeries(next);
    }, 150);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- not for older bars
  }, [client, ready, indicatorIds, symbol, timeframe, newest, barCount === 0]);

  const markers = useMemo(() => {
    const ids = new Set(strategyIds.split(','));
    const all = [...history, ...log].filter((s) => s.symbol === symbol && ids.has(s.listing_id));
    const seen = new Set<number>();
    return all.filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true))).map(signalToMarker);
  }, [history, log, symbol, strategyIds]);

  const studies = useMemo(() => {
    const out: ComputedStudy[] = [];
    for (const [id, rr] of Object.entries(series)) {
      const item = feed.find((f) => f.listing.id === id);
      if (!item) continue;
      out.push(...buildMarketStudies({ id, title: item.listing.title }, rr, candlesRef.current));
    }
    return out;
    // barCount, start: re-align when bars are added
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, feed, barCount, start]);

  const retry = useCallback(() => setReload((r) => r + 1), []);

  /** Live signals plus history for the current symbol, newest first, without duplicates (for the panels). */
  const recent = useMemo(() => {
    const seen = new Set<number>();
    return [...log, ...history]
      .filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)))
      .sort((a, b) => b.bar_time - a.bar_time || b.id - a.id)
      .slice(0, 200);
  }, [log, history]);

  const phase = marketPhase(state, opts.auth);

  return { state, phase, feed, log, history, recent, markers, studies, stream, retry };
}
