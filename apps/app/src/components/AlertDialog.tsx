import { useMemo, useState } from 'react';
import { toolDef, type Drawing } from '@openwick/chart';
import { TIMEFRAMES, tfLabel, normalizeSymbolId, type Timeframe } from '../data';
import { createAlert } from '../alerts/store';
import { isAlertableDrawing, isFibDrawing } from '../alerts/evaluate';
import type { Alert, AlertCondition, AlertFrequency, CrossDir } from '../alerts/types';
import { Modal, Switch } from './ui';

type Type = 'cross' | 'range' | 'pctmove' | 'drawing' | 'rsi' | 'ma-cross';

const EXPIRY: { v: string; label: string; ms: number | null }[] = [
  { v: 'never', label: 'Never', ms: null },
  { v: '1h', label: '1 hour', ms: 3_600_000 },
  { v: '1d', label: '1 day', ms: 86_400_000 },
  { v: '7d', label: '1 week', ms: 7 * 86_400_000 },
  { v: '30d', label: '1 month', ms: 30 * 86_400_000 },
];

export interface AlertDialogProps {
  /** Existing alert to edit. */
  alert?: Alert;
  symbol: string;
  timeframe: Timeframe;
  lastPrice: number | null;
  /** Prefill: a price (axis context menu) or a drawing (drawing settings bar). */
  price?: number;
  drawingId?: string;
  drawings: Drawing[];
  onSave(a: Alert, isNew: boolean): void;
  onClose(): void;
}

const num = (s: string): number => (s.trim() === '' ? NaN : Number(s));

function typeOf(c: AlertCondition): Type {
  if (c.kind === 'indicator') return 'rsi';
  return c.kind;
}

/** Create / edit dialog for one alert. */
export function AlertDialog(p: AlertDialogProps) {
  const edit = p.alert;
  const c0 = edit?.condition;
  const alertable = useMemo(
    () => p.drawings.filter((d) => isAlertableDrawing(d.type)),
    [p.drawings],
  );
  const startDrawing = alertable.find(
    (d) => d.id === (c0?.kind === 'drawing' ? c0.drawingId : p.drawingId),
  );
  const last = p.lastPrice;

  const initialPrice =
    c0?.kind === 'cross' ? c0.level : (p.price ?? (last !== null ? last : undefined));
  const initialDir: CrossDir =
    c0 && 'dir' in c0
      ? c0.dir
      : p.price !== undefined && last !== null
        ? p.price >= last
          ? 'up'
          : 'down'
        : 'either';

  const [symbol, setSymbol] = useState(edit?.symbol ?? p.symbol);
  const [type, setType] = useState<Type>(c0 ? typeOf(c0) : startDrawing ? 'drawing' : 'cross');
  const [price, setPrice] = useState(initialPrice === undefined ? '' : String(round(initialPrice)));
  const [dir, setDir] = useState<CrossDir>(initialDir);
  const [low, setLow] = useState(
    c0?.kind === 'range' ? String(c0.low) : last ? String(round(last * 0.99)) : '',
  );
  const [high, setHigh] = useState(
    c0?.kind === 'range' ? String(c0.high) : last ? String(round(last * 1.01)) : '',
  );
  const [mode, setMode] = useState<'enter' | 'exit'>(c0?.kind === 'range' ? c0.mode : 'enter');
  const [pct, setPct] = useState(c0?.kind === 'pctmove' ? String(c0.pct) : '2');
  const [minutes, setMinutes] = useState(c0?.kind === 'pctmove' ? String(c0.minutes) : '60');
  const [drawingId, setDrawingId] = useState(startDrawing?.id ?? alertable[0]?.id ?? '');
  const [fibLevel, setFibLevel] = useState<string>(
    c0?.kind === 'drawing' && c0.level !== null ? String(c0.level) : 'line',
  );
  const [rsiLen, setRsiLen] = useState(
    c0?.kind === 'indicator' ? String(c0.params.length ?? 14) : '14',
  );
  const [rsiOp, setRsiOp] = useState<'above' | 'below'>(c0?.kind === 'indicator' ? c0.op : 'above');
  const [rsiLevel, setRsiLevel] = useState(c0?.kind === 'indicator' ? String(c0.level) : '70');
  const [ma, setMa] = useState<'ema' | 'sma'>(c0?.kind === 'ma-cross' ? c0.ma : 'ema');
  const [fast, setFast] = useState(c0?.kind === 'ma-cross' ? String(c0.fast) : '9');
  const [slow, setSlow] = useState(c0?.kind === 'ma-cross' ? String(c0.slow) : '21');
  const [tf, setTf] = useState<Timeframe>(edit?.timeframe ?? p.timeframe);
  const [frequency, setFrequency] = useState<AlertFrequency>(edit?.frequency ?? 'once');
  const [expiry, setExpiry] = useState('never');
  const [message, setMessage] = useState(edit?.message ?? '');
  const [sound, setSound] = useState(edit?.sound ?? true);
  const [error, setError] = useState('');

  const drawing = alertable.find((d) => d.id === drawingId);
  const fibLevels =
    drawing && isFibDrawing(drawing.type) ? (toolDef(drawing.type).levels?.all ?? []) : [];
  const barBased = type === 'rsi' || type === 'ma-cross' || frequency === 'bar-close';
  const showDir =
    type === 'cross' || type === 'pctmove' || type === 'drawing' || type === 'ma-cross';

  const build = (): AlertCondition | string => {
    switch (type) {
      case 'cross': {
        const level = num(price);
        return Number.isFinite(level) && level > 0
          ? { kind: 'cross', level, dir }
          : 'Enter a price above 0.';
      }
      case 'range': {
        const l = num(low);
        const h = num(high);
        return Number.isFinite(l) && Number.isFinite(h) && l < h
          ? { kind: 'range', low: l, high: h, mode }
          : 'Enter a range with low below high.';
      }
      case 'pctmove': {
        const pc = num(pct);
        const m = num(minutes);
        return pc > 0 && m >= 1 && m <= 1000
          ? { kind: 'pctmove', pct: pc, minutes: Math.round(m), dir }
          : 'Enter a percent above 0 and 1 to 1000 minutes.';
      }
      case 'drawing': {
        if (!drawing) return 'Draw a trend line, ray, horizontal line or fib first.';
        const level = fibLevel === 'line' ? null : Number(fibLevel);
        if (isFibDrawing(drawing.type) && level === null) return 'Pick a fib level.';
        return {
          kind: 'drawing',
          drawingId: drawing.id,
          drawingType: drawing.type,
          points: drawing.points,
          extendLeft: drawing.extendLeft === true,
          extendRight: drawing.extendRight === true,
          level: isFibDrawing(drawing.type) ? level : null,
          dir,
        };
      }
      case 'rsi': {
        const len = num(rsiLen);
        const lvl = num(rsiLevel);
        return len >= 1 && len <= 500 && lvl >= 0 && lvl <= 100
          ? {
              kind: 'indicator',
              indicator: 'rsi',
              params: { length: Math.round(len), source: 'close' },
              output: 'rsi',
              op: rsiOp,
              level: lvl,
            }
          : 'RSI length 1-500 and level 0-100.';
      }
      case 'ma-cross': {
        const f = num(fast);
        const s = num(slow);
        return f >= 1 && s > f && s <= 500
          ? { kind: 'ma-cross', ma, fast: Math.round(f), slow: Math.round(s), dir }
          : 'Fast length must be below slow length (max 500).';
      }
    }
  };

  const submit = () => {
    const sym = normalizeSymbolId(symbol);
    if (!sym) return setError('Enter a valid symbol, e.g. BTCUSDT or bybit:ETHUSDT.');
    const condition = build();
    if (typeof condition === 'string') return setError(condition);
    const ms = EXPIRY.find((e) => e.v === expiry)?.ms ?? null;
    const patch = {
      symbol: sym,
      timeframe: tf,
      condition,
      frequency:
        type === 'rsi' || type === 'ma-cross'
          ? frequency === 'every'
            ? 'every'
            : 'once'
          : frequency,
      message: message.trim().slice(0, 200),
      sound,
      expiresAt: expiry === 'never' ? (edit?.expiresAt ?? null) : Date.now() + (ms ?? 0),
    } satisfies Partial<Alert>;
    if (edit)
      p.onSave(
        {
          ...edit,
          ...patch,
          status: edit.status === 'fired' || edit.status === 'expired' ? 'active' : edit.status,
        },
        false,
      );
    else p.onSave(createAlert(patch), true);
  };

  return (
    <Modal
      title={edit ? 'Edit alert' : 'Create alert'}
      onClose={p.onClose}
      width={420}
      footer={
        <>
          <span className="spacer" />
          <button type="button" className="btn" onClick={p.onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" data-testid="alert-submit" onClick={submit}>
            {edit ? 'Save' : 'Create'}
          </button>
        </>
      }
    >
      <form
        className="alert-form"
        data-testid="alert-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="field">
          <span>Symbol</span>
          <input
            type="text"
            data-testid="alert-symbol"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value.toUpperCase())}
            style={{ width: 140 }}
          />
        </label>
        <label className="field">
          <span>Condition</span>
          <select
            data-testid="alert-type"
            value={type}
            onChange={(e) => setType(e.target.value as Type)}
          >
            <option value="cross">Price crossing</option>
            <option value="range">Price range</option>
            <option value="pctmove">% move</option>
            <option value="drawing">Drawing (line / fib)</option>
            <option value="rsi">RSI</option>
            <option value="ma-cross">Moving average cross</option>
          </select>
        </label>

        {type === 'cross' && (
          <label className="field">
            <span>Price</span>
            <input
              type="number"
              step="any"
              data-testid="alert-price"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </label>
        )}
        {type === 'range' && (
          <>
            <label className="field">
              <span>Low</span>
              <input
                type="number"
                step="any"
                data-testid="alert-low"
                value={low}
                onChange={(e) => setLow(e.target.value)}
              />
            </label>
            <label className="field">
              <span>High</span>
              <input
                type="number"
                step="any"
                data-testid="alert-high"
                value={high}
                onChange={(e) => setHigh(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Trigger when price</span>
              <select
                data-testid="alert-mode"
                value={mode}
                onChange={(e) => setMode(e.target.value as 'enter' | 'exit')}
              >
                <option value="enter">Enters the range</option>
                <option value="exit">Exits the range</option>
              </select>
            </label>
          </>
        )}
        {type === 'pctmove' && (
          <>
            <label className="field">
              <span>Move (%)</span>
              <input
                type="number"
                step="any"
                data-testid="alert-pct"
                value={pct}
                onChange={(e) => setPct(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Within (minutes)</span>
              <input
                type="number"
                data-testid="alert-minutes"
                value={minutes}
                onChange={(e) => setMinutes(e.target.value)}
              />
            </label>
          </>
        )}
        {type === 'drawing' &&
          (alertable.length === 0 ? (
            <p className="muted">
              No trend line, ray, horizontal line or fib on {p.symbol}. Draw one, select it, then
              use the bell in its settings bar.
            </p>
          ) : (
            <>
              <label className="field">
                <span>Drawing</span>
                <select
                  data-testid="alert-drawing"
                  value={drawingId}
                  onChange={(e) => setDrawingId(e.target.value)}
                >
                  {alertable.map((d, i) => (
                    <option key={d.id} value={d.id}>
                      {toolDef(d.type).label} #{i + 1}
                    </option>
                  ))}
                </select>
              </label>
              {fibLevels.length > 0 && (
                <label className="field">
                  <span>Level</span>
                  <select
                    data-testid="alert-fib-level"
                    value={fibLevel}
                    onChange={(e) => setFibLevel(e.target.value)}
                  >
                    <option value="line" disabled>
                      Select…
                    </option>
                    {fibLevels.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          ))}
        {type === 'rsi' && (
          <>
            <label className="field">
              <span>RSI length</span>
              <input
                type="number"
                data-testid="alert-rsi-length"
                value={rsiLen}
                onChange={(e) => setRsiLen(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Trigger when RSI goes</span>
              <select
                data-testid="alert-rsi-op"
                value={rsiOp}
                onChange={(e) => setRsiOp(e.target.value as 'above' | 'below')}
              >
                <option value="above">Above</option>
                <option value="below">Below</option>
              </select>
            </label>
            <label className="field">
              <span>Level</span>
              <input
                type="number"
                step="any"
                data-testid="alert-rsi-level"
                value={rsiLevel}
                onChange={(e) => setRsiLevel(e.target.value)}
              />
            </label>
          </>
        )}
        {type === 'ma-cross' && (
          <>
            <label className="field">
              <span>Average</span>
              <select
                data-testid="alert-ma"
                value={ma}
                onChange={(e) => setMa(e.target.value as 'ema' | 'sma')}
              >
                <option value="ema">EMA</option>
                <option value="sma">SMA</option>
              </select>
            </label>
            <label className="field">
              <span>Fast length</span>
              <input
                type="number"
                data-testid="alert-fast"
                value={fast}
                onChange={(e) => setFast(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Slow length</span>
              <input
                type="number"
                data-testid="alert-slow"
                value={slow}
                onChange={(e) => setSlow(e.target.value)}
              />
            </label>
          </>
        )}
        {showDir && (
          <label className="field">
            <span>Direction</span>
            <select
              data-testid="alert-dir"
              value={dir}
              onChange={(e) => setDir(e.target.value as CrossDir)}
            >
              <option value="either">Either way</option>
              <option value="up">Up (crossing above)</option>
              <option value="down">Down (crossing below)</option>
            </select>
          </label>
        )}
        {barBased && (
          <label className="field">
            <span>Bar timeframe</span>
            <select
              data-testid="alert-tf"
              value={tf}
              onChange={(e) => setTf(e.target.value as Timeframe)}
            >
              {[...new Set([...TIMEFRAMES, p.timeframe, tf])].map((t) => (
                <option key={t} value={t}>
                  {tfLabel(t)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          <span>Trigger</span>
          <select
            data-testid="alert-frequency"
            value={frequency}
            onChange={(e) => setFrequency(e.target.value as AlertFrequency)}
          >
            <option value="once">Only once</option>
            <option value="every">Every time</option>
            {type !== 'rsi' && type !== 'ma-cross' && (
              <option value="bar-close">Once per bar close</option>
            )}
          </select>
        </label>
        <label className="field">
          <span>Expires</span>
          <select
            data-testid="alert-expiry"
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
          >
            {EXPIRY.map((x) => (
              <option key={x.v} value={x.v}>
                {edit?.expiresAt && x.v === 'never' ? 'Keep current' : x.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field col">
          <span>Message (optional)</span>
          <input
            type="text"
            data-testid="alert-message"
            maxLength={200}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Shown in the notification"
          />
        </label>
        <div className="field">
          <span>Play a sound</span>
          <Switch checked={sound} onChange={setSound} label="Play a sound" />
        </div>
        {error && (
          <p className="error-text" role="alert" data-testid="alert-error">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

function round(n: number): number {
  const a = Math.abs(n);
  return Number(n.toFixed(a >= 1000 ? 2 : a >= 1 ? 4 : 8));
}
