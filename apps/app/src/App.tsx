import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ChartView } from './components/ChartView';
import {
  TIMEFRAMES,
  TIMEFRAME_MS,
  createFallbackProvider,
  createPrimaryProvider,
  type KlinesResult,
  type Timeframe,
} from './data';
import type { Candle } from '@openwick/chart';

type State =
  | { status: 'loading' }
  | { status: 'ready'; candles: Candle[]; source: string; synthetic: boolean; note?: string }
  | { status: 'error'; message: string };

function initialParams() {
  const q = new URLSearchParams(window.location.search);
  const tf = q.get('tf') as Timeframe | null;
  return {
    symbol: (q.get('symbol') ?? 'BTCUSDT').toUpperCase(),
    timeframe: tf && TIMEFRAMES.includes(tf) ? tf : ('1h' as Timeframe),
    // ?demo=1 skips the network entirely (offline use, screenshots, tests).
    demo: q.get('demo') === '1',
  };
}

export function App() {
  const init = useMemo(initialParams, []);
  const [symbol, setSymbol] = useState(init.symbol);
  const [draft, setDraft] = useState(init.symbol);
  const [timeframe, setTimeframe] = useState<Timeframe>(init.timeframe);
  const [forceDemo, setForceDemo] = useState(init.demo);
  const [reloadKey, setReloadKey] = useState(0);
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    const ctrl = new AbortController();
    setState({ status: 'loading' });
    const req = { symbol, timeframe, limit: 500, signal: ctrl.signal };
    const demo = createFallbackProvider();

    const run = async () => {
      try {
        if (forceDemo) {
          const r = await demo.getKlines(req);
          return ready(r);
        }
        const r = await createPrimaryProvider().getKlines(req);
        if (r.candles.length === 0) throw new Error(`No data for ${symbol}`);
        return ready(r);
      } catch (e) {
        if (ctrl.signal.aborted) return;
        setState({ status: 'error', message: e instanceof Error ? e.message : String(e) });
      }
    };
    const ready = (r: KlinesResult) =>
      setState({ status: 'ready', candles: r.candles, source: r.source, synthetic: r.synthetic });
    void run();
    return () => ctrl.abort();
  }, [symbol, timeframe, forceDemo, reloadKey]);

  const submit = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      const s = draft.trim().toUpperCase();
      if (!/^[A-Z0-9]{2,20}$/.test(s)) return;
      setForceDemo(init.demo);
      if (s === symbol) setReloadKey((k) => k + 1);
      setSymbol(s);
    },
    [draft, symbol, init.demo],
  );

  return (
    <div className="app">
      <header className="toolbar">
        <span className="brand">
          <span className="brand-dot" aria-hidden /> openwick
        </span>
        <form onSubmit={submit} className="symbol-form">
          <input
            aria-label="Symbol"
            className="symbol-input"
            value={draft}
            spellCheck={false}
            autoCapitalize="characters"
            onChange={(e) => setDraft(e.target.value)}
          />
        </form>
        <div className="tf" role="group" aria-label="Timeframe">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              className={tf === timeframe ? 'tf-btn active' : 'tf-btn'}
              aria-pressed={tf === timeframe}
              onClick={() => setTimeframe(tf)}
            >
              {tf}
            </button>
          ))}
        </div>
        <span className="spacer" />
        {state.status === 'ready' && (
          <span className={state.synthetic ? 'badge warn' : 'badge'}>{state.source}</span>
        )}
      </header>

      <main className="stage">
        {state.status === 'ready' && (
          <ChartView candles={state.candles} intervalMs={TIMEFRAME_MS[timeframe]} />
        )}
        {state.status === 'loading' && <div className="overlay">Loading {symbol}…</div>}
        {state.status === 'error' && (
          <div className="overlay error" role="alert">
            <p className="err-title">Could not load {symbol}</p>
            <p className="err-msg">{state.message}</p>
            <div className="err-actions">
              <button onClick={() => setReloadKey((k) => k + 1)}>Retry</button>
              <button className="primary" onClick={() => setForceDemo(true)}>
                Use demo data
              </button>
            </div>
            <p className="hint">Demo data is synthetic and deterministic. It is not market data.</p>
          </div>
        )}
        {state.status === 'ready' && state.synthetic && (
          <div className="corner-note">Synthetic demo data, not real prices</div>
        )}
      </main>
    </div>
  );
}
