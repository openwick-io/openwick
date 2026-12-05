import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { Candle, Marker } from '@openwick/chart';
import { DEFAULT_BT, resultToJson, tradesToCsv } from '../studio/backtest';
import { tradeMarkers } from '../studio/chartmath';
import { TEMPLATES } from '../studio/templates';
import { useStudio } from '../studio/useStudio';
import '../studio/studio.css';
import { Icon } from './icons';
import { StudioEditor } from './StudioEditor';
import { StudioOptimize, StudioWalkForward } from './StudioOptimize';
import { StudioResults } from './StudioResults';
import { StudioParams, StudioSettings } from './StudioSetup';
import { defaultRange } from '../studio/optimize';
import type { SweepSetting } from '../studio/store';

type Tab = 'results' | 'optimize' | 'wf';

function download(name: string, mime: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * The Studio: a local strategy lab (editor, parameters, backtest, optimisation, walk-forward). Runs entirely in
 * this browser / app, needs no account and sends nothing anywhere.
 */
export function StudioView(p: {
  candlesRef: MutableRefObject<Candle[]>;
  symbol: string;
  timeframe: string;
  ready: boolean;
  barCount: number;
  onClose(): void;
  /** Markers to draw on the main chart (empty clears them). */
  onMarkers(m: Marker[]): void;
  hasMarkers: boolean;
}) {
  const st = useStudio({
    candlesRef: p.candlesRef,
    symbol: p.symbol,
    timeframe: p.timeframe,
    ready: p.ready,
    barCount: p.barCount,
  });
  const [tab, setTab] = useState<Tab>('results');
  const [menu, setMenu] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const down = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, [menu]);

  const r = st.result;
  const trades = useMemo(
    () => (r ? [...r.trades, ...(r.openTrade ? [r.openTrade] : [])] : []),
    [r],
  );

  // selecting a trade highlights it on the main chart
  useEffect(() => {
    const t = trades.find((x) => x.n === selected);
    if (t) p.onMarkers(tradeMarkers([t], 'Studio'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, trades]);
  useEffect(() => setSelected(null), [st.project.id]);

  const onSweep = (name: string, s: SweepSetting) =>
    st.setOptimize({ sweeps: { ...st.state.optimize.sweeps, [name]: s } });
  // seed ranges for params that have none yet, so the inputs are meaningful before ticking
  const sweepsWithDefaults = useMemo(() => {
    const out = { ...st.state.optimize.sweeps };
    for (const d of st.numericDefs)
      if (!out[d.name]) {
        const rg = defaultRange(d);
        if (rg) out[d.name] = { enabled: false, from: rg.from, to: rg.to, step: rg.step };
      }
    return out;
  }, [st.numericDefs, st.state.optimize.sweeps]);
  const optimizeSettings = { ...st.state.optimize, sweeps: sweepsWithDefaults };

  const applyParams = (c: Record<string, number>) => st.setParams(c);

  const barsAvailable = p.candlesRef.current.length;
  const barsUsed = Math.min(barsAvailable, st.state.settings.maxBars);
  const status = st.run.status;

  return (
    <div
      className="studio-view"
      data-testid="studio-view"
      ref={root}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="studio-head">
        <b className="studio-title">
          <Icon name="strategy" size={16} /> Studio
        </b>
        <span
          className="studio-local"
          data-tip="Everything runs on this device. No login, nothing is sent anywhere."
        >
          local
        </span>
        <span className="sep" />
        <select
          className="studio-select"
          aria-label="Project"
          data-testid="studio-project-select"
          value={st.project.id}
          onChange={(e) => st.selectProject(e.target.value)}
        >
          {st.state.projects.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        <input
          className="studio-name"
          aria-label="Project name"
          data-testid="studio-project-name"
          value={st.project.name}
          onChange={(e) => st.rename(e.target.value)}
        />
        <div className="popover-anchor" ref={menuRef}>
          <button
            type="button"
            className="btn small"
            data-testid="studio-templates"
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => setMenu((m) => !m)}
          >
            Templates ▾
          </button>
          {menu && (
            <div className="studio-menu" role="menu" data-testid="studio-templates-menu">
              <button
                type="button"
                role="menuitem"
                data-testid="studio-project-new"
                onClick={() => {
                  st.newBlank();
                  setMenu(false);
                }}
              >
                <b>Blank strategy</b>
                <span>EMA cross skeleton you can edit</span>
              </button>
              {TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="menuitem"
                  data-testid={`studio-template-${t.id}`}
                  onClick={() => {
                    st.newFromTemplate(t.id);
                    setMenu(false);
                  }}
                >
                  <b>{t.name}</b>
                  <span>{t.description}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          className="btn small danger"
          data-testid="studio-project-delete"
          onClick={() => {
            if (window.confirm(`Delete "${st.project.name}"?`)) st.deleteProject();
          }}
        >
          Delete
        </button>
        <span className="spacer" />
        <span
          className="studio-data num"
          data-testid="studio-data"
          data-tip="The candles on your chart are the test data"
        >
          {p.symbol} · {p.timeframe} · {barsUsed} bars
        </span>
        <label
          className="studio-live"
          data-tip="Re-run automatically when code, parameters or settings change"
        >
          <input
            type="checkbox"
            data-testid="studio-live"
            checked={st.state.live}
            onChange={(e) => st.setLive(e.target.checked)}
          />
          Live
        </label>
        <button
          type="button"
          className="btn primary"
          data-testid="studio-run"
          disabled={!p.ready || status === 'running'}
          onClick={() => void st.runNow()}
        >
          {status === 'running' ? 'Running…' : 'Run'}
        </button>
        <span className="sep" />
        <button
          type="button"
          className="btn small"
          data-testid="studio-export-csv"
          disabled={!r}
          onClick={() =>
            r && download(`${p.symbol}-${p.timeframe}-trades.csv`, 'text/csv', tradesToCsv(r))
          }
        >
          CSV
        </button>
        <button
          type="button"
          className="btn small"
          data-testid="studio-export-json"
          disabled={!r}
          onClick={() =>
            r &&
            download(
              `${p.symbol}-${p.timeframe}-backtest.json`,
              'application/json',
              resultToJson({
                symbol: p.symbol,
                interval: p.timeframe,
                params: st.params,
                options: { ...DEFAULT_BT, ...st.btOptions },
                result: r,
              }),
            )
          }
        >
          JSON
        </button>
        <button
          type="button"
          className="btn small"
          data-testid="studio-show-on-chart"
          disabled={!r || trades.length === 0}
          data-tip="Mark every trade on the main chart and return to it"
          onClick={() => {
            p.onMarkers(tradeMarkers(trades.slice(-400), 'Studio'));
            p.onClose();
          }}
        >
          Show on chart
        </button>
        {p.hasMarkers && (
          <button
            type="button"
            className="btn small"
            data-testid="studio-clear-markers"
            onClick={() => {
              p.onMarkers([]);
              setSelected(null);
            }}
          >
            Clear markers
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          data-testid="studio-close"
          aria-label="Close Studio (Alt+S)"
          data-tip="Back to the chart (Alt+S)"
          onClick={p.onClose}
        >
          <Icon name="close" size={16} />
        </button>
      </div>

      <div className="studio-body">
        <div className="studio-col studio-col-editor">
          <StudioEditor
            files={st.files}
            active={st.project.active}
            diagnostics={st.diagnostics}
            onChange={st.setSource}
            onSelect={st.setActiveFile}
            onAdd={st.addFile}
            onDelete={st.deleteFile}
            onRun={() => void st.runNow()}
          />
        </div>
        <div className="studio-col studio-col-setup">
          <StudioParams
            defs={st.defs}
            values={st.params}
            onChange={st.setParam}
            onReset={st.resetParams}
          />
          <StudioSettings
            s={st.state.settings}
            barsAvailable={barsAvailable}
            onChange={st.setSettings}
          />
        </div>
        <div className="studio-col studio-col-results">
          <div className="studio-tabs" role="tablist">
            {(
              [
                ['results', 'Results'],
                ['optimize', 'Optimise'],
                ['wf', 'Walk-forward'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className={tab === id ? 'active' : ''}
                data-testid={`studio-tab-${id}`}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
            <span className="spacer" />
            <span className="muted studio-runinfo num" data-testid="studio-runinfo">
              {st.run.status === 'ok' &&
                `${st.run.ms} ms · ${st.run.outcome?.run.signals.length ?? 0} signals`}
              {st.run.status === 'running' && 'running…'}
              {st.run.status === 'error' && <span className="down">error</span>}
            </span>
          </div>
          <div className="studio-tabbody">
            {tab === 'results' && (
              <StudioResults
                run={st.run}
                result={r}
                stale={st.stale}
                selected={selected}
                onSelect={setSelected}
              />
            )}
            {tab === 'optimize' && (
              <StudioOptimize
                opt={st.opt}
                settings={optimizeSettings}
                numericDefs={st.numericDefs}
                ranges={st.ranges}
                current={st.params}
                onSettings={st.setOptimize}
                onSweep={onSweep}
                onRun={() => void st.startOptimize()}
                onCancel={st.cancelJob}
                onApply={applyParams}
              />
            )}
            {tab === 'wf' && (
              <StudioWalkForward
                wf={st.wf}
                settings={st.state.wf}
                barsUsed={barsUsed}
                optimize={optimizeSettings}
                numericDefs={st.numericDefs}
                ranges={st.ranges}
                onSettings={st.setWf}
                onSweep={onSweep}
                onRun={() => void st.startWalkForward()}
                onCancel={st.cancelJob}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
