import { useMemo, useState } from 'react';
import type { Drawing } from '@openwick/chart';
import { TIMEFRAMES, tfLabel, normalizeSymbolId, type Timeframe } from '../data';
import { createAlert } from '../alerts/store';
import {
  MAX_CONDITIONS,
  conditionsOf,
  type Alert,
  type AlertCondition,
  type AlertFrequency,
} from '../alerts/types';
import {
  AlertConditionFields,
  alertableDrawings,
  conditionOf,
  draftOf,
  needsBars,
  type Draft,
} from './AlertConditionFields';
import { IconButton, Modal, Switch } from './ui';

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

/** Create / edit dialog for one alert. */
export function AlertDialog(p: AlertDialogProps) {
  const edit = p.alert;
  const drawings = useMemo(() => alertableDrawings(p.drawings), [p.drawings]);
  const start = { last: p.lastPrice, drawings };
  const [symbol, setSymbol] = useState(edit?.symbol ?? p.symbol);
  const [drafts, setDrafts] = useState<Draft[]>(() =>
    edit
      ? conditionsOf(edit).map((c) => draftOf(c, start))
      : [draftOf(undefined, { ...start, price: p.price, drawingId: p.drawingId })],
  );
  const several = drafts.length > 1;
  const [tf, setTf] = useState<Timeframe>(edit?.timeframe ?? p.timeframe);
  const [frequency, setFrequency] = useState<AlertFrequency>(edit?.frequency ?? 'once');
  const [expiry, setExpiry] = useState('never');
  const [message, setMessage] = useState(edit?.message ?? '');
  const [sound, setSound] = useState(edit?.sound ?? true);
  const [error, setError] = useState('');

  const onBars = drafts.some(needsBars);
  const change = (i: number, patch: Partial<Draft>) =>
    setDrafts((l) => l.map((d, j) => (j === i ? { ...d, ...patch } : d)));

  const submit = () => {
    const sym = normalizeSymbolId(symbol);
    if (!sym) return setError('Enter a valid symbol, e.g. BTCUSDT or bybit:ETHUSDT.');
    const all: AlertCondition[] = [];
    for (const d of drafts) {
      const c = conditionOf(d, drawings, several);
      if (typeof c === 'string') return setError(c);
      all.push(c);
    }
    const [condition, ...more] = all as [AlertCondition, ...AlertCondition[]];
    const ms = EXPIRY.find((e) => e.v === expiry)?.ms ?? null;
    const patch = {
      symbol: sym,
      timeframe: tf,
      condition,
      more: more.length ? more : undefined,
      frequency: onBars ? (frequency === 'every' ? 'every' : 'once') : frequency,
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
        {drafts.map((d, i) => (
          <div className={`alert-part${several ? ' boxed' : ''}`} key={i}>
            {i > 0 && <span className="alert-and">and</span>}
            {several && (
              <IconButton
                icon="close"
                size={14}
                label="Remove condition"
                className="alert-part-x"
                testId={`alert-remove-${i + 1}`}
                onClick={() => setDrafts((l) => l.filter((_, j) => j !== i))}
              />
            )}
            <AlertConditionFields
              draft={d}
              onChange={(patch) => change(i, patch)}
              drawings={drawings}
              symbol={p.symbol}
              several={several}
              suffix={i ? `-${i + 1}` : ''}
            />
          </div>
        ))}
        {drafts.length < MAX_CONDITIONS && (
          <button
            type="button"
            className="text-btn alert-add"
            data-testid="alert-add-condition"
            onClick={() => setDrafts((l) => [...l, { ...draftOf(undefined, start), type: 'rsi' }])}
          >
            + Add condition
          </button>
        )}
        {(onBars || frequency === 'bar-close') && (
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
            {!onBars && <option value="bar-close">Once per bar close</option>}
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
