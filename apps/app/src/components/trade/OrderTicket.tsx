import { useState } from 'react';
import { SourceTag } from '../DataSourceSearch';
import { displaySymbol } from '../../data';
import type { Intent, Kind, Side } from '../../trade/types';
import { amount, priceText, type Trading } from '../../trade/useTrading';
import './trade.css';

type Type = Kind['type'];
const TYPES: [Type, string][] = [
  ['market', 'Market'],
  ['limit', 'Limit'],
  ['stop', 'Stop'],
];

/** Digits and one point; a comma counts as a point. */
const clean = (v: string): string | null => {
  const t = v.replace(',', '.').trim();
  return /^\d*\.?\d*$/.test(t) ? t : null;
};
const valid = (v: string) => Number(v) > 0;

function NumberField(p: {
  label: string;
  value: string;
  unit?: string;
  placeholder?: string;
  testId: string;
  onChange(v: string): void;
}) {
  return (
    <label className="tk-field">
      <span>{p.label}</span>
      <input
        className="num"
        inputMode="decimal"
        autoComplete="off"
        value={p.value}
        placeholder={p.placeholder}
        data-testid={p.testId}
        onChange={(e) => {
          const v = clean(e.target.value);
          if (v !== null) p.onChange(v);
        }}
      />
      {p.unit && <small>{p.unit}</small>}
    </label>
  );
}

/** Buy or sell the market of the focused chart. */
export function OrderTicket({ t, symbol }: { t: Trading; symbol: string }) {
  const { instrument: ins, state } = t;
  if (state.status === 'off')
    return (
      <div className="tk-empty">
        <button
          type="button"
          className="btn primary"
          data-testid="paper-start-ticket"
          onClick={t.start}
        >
          Start paper trading
        </button>
        <p className="muted">Real prices, invented money.</p>
      </div>
    );
  if (state.status !== 'ready' || !ins)
    return (
      <p className="empty">
        {t.blocked ??
          (state.status === 'broken' ? 'The paper account could not be read.' : 'Loading…')}
      </p>
    );
  // Another market: nothing of the last order may stay behind.
  return <Form key={symbol} t={t} symbol={symbol} />;
}

function Form({ t, symbol }: { t: Trading; symbol: string }) {
  const ins = t.instrument as NonNullable<Trading['instrument']>;
  const last = t.prices[symbol] ?? 0;
  const [side, setSide] = useState<Side>('buy');
  const [type, setType] = useState<Type>('market');
  const [price, setPrice] = useState('');
  const [size, setSize] = useState('');
  const [unit, setUnit] = useState<'base' | 'quote'>('base');
  const [protect, setProtect] = useState(false);
  const [tp, setTp] = useState('');
  const [sl, setSl] = useState('');
  const [sending, setSending] = useState(false);

  const kind: Kind =
    type === 'market'
      ? { type }
      : type === 'limit'
        ? { type, price: price || '0' }
        : { type, trigger: price || '0' };
  const protection = protect && side === 'buy';
  const intent = (value: string, u: Intent['size']['unit']): Intent => ({
    instrument: ins,
    side,
    kind,
    size: { unit: u, value },
    take_profit: protection && valid(tp) ? tp : null,
    stop_loss: protection && valid(sl) ? sl : null,
    // Take profit and stop loss orders make room for a sale by hand.
    close: side === 'sell',
  });
  const complete = valid(size) && (type === 'market' || valid(price));
  const check = complete ? t.store.preview(intent(size, unit), String(last)) : {};
  const q = check.quote;
  const free = t.store.preview(
    { ...intent('100', 'percent'), kind: { type: 'market' }, take_profit: null, stop_loss: null },
    String(last),
  ).quote?.free;

  const choose = (kindOf: Type) => {
    setType(kindOf);
    if (kindOf !== 'market' && !price) {
      const digits = ins.tick.includes('.') ? (ins.tick.split('.')[1] ?? '').length : 0;
      setPrice(last.toFixed(digits));
    }
  };
  const percent = (p: number) => {
    const r = t.store.preview(intent(String(p), 'percent'), String(last));
    setUnit('base');
    setSize(r.quote ? String(r.quote.qty) : '');
  };
  const send = async () => {
    if (!q || sending) return;
    setSending(true);
    if (await t.place(intent(size, unit))) setSize('');
    setSending(false);
  };

  const word = side === 'buy' ? 'Buy' : 'Sell';
  return (
    <div className="ticket" data-testid="ticket">
      <div className="tk-market">
        <b>{displaySymbol(symbol)}</b>
        <SourceTag id={symbol} />
        <span className="num">{priceText(last, ins)}</span>
      </div>
      <div className="seg tk-side" role="group" aria-label="Side">
        {(['buy', 'sell'] as const).map((s) => (
          <button
            key={s}
            type="button"
            className={side === s ? `active ${s}` : ''}
            aria-pressed={side === s}
            data-testid={`ticket-${s}`}
            onClick={() => setSide(s)}
          >
            {s === 'buy' ? 'Buy' : 'Sell'}
          </button>
        ))}
      </div>
      <div className="seg" role="group" aria-label="Order type">
        {TYPES.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={type === id ? 'active' : ''}
            aria-pressed={type === id}
            data-testid={`ticket-${id}`}
            onClick={() => choose(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {type !== 'market' && (
        <NumberField
          label={type === 'stop' ? 'Trigger' : 'Price'}
          value={price}
          unit={ins.quote}
          testId="ticket-price"
          onChange={setPrice}
        />
      )}
      <div className="tk-size">
        <NumberField
          label="Size"
          value={size}
          placeholder="0"
          testId="ticket-size"
          onChange={setSize}
        />
        <select
          aria-label="Size in"
          value={unit}
          onChange={(e) => {
            setUnit(e.target.value as 'base' | 'quote');
            setSize('');
          }}
        >
          <option value="base">{ins.base}</option>
          <option value="quote">{ins.quote}</option>
        </select>
      </div>
      <div className="tk-pct">
        {[25, 50, 75, 100].map((n) => (
          <button key={n} type="button" data-testid={`ticket-pct-${n}`} onClick={() => percent(n)}>
            {n}%
          </button>
        ))}
      </div>
      {side === 'buy' && (
        <label className="tk-check">
          <input
            type="checkbox"
            checked={protect}
            data-testid="ticket-protect"
            onChange={(e) => setProtect(e.target.checked)}
          />
          Take profit / stop loss
        </label>
      )}
      {protection && (
        <div className="tk-pair">
          <NumberField label="TP" value={tp} testId="ticket-tp" onChange={setTp} />
          <NumberField label="SL" value={sl} testId="ticket-sl" onChange={setSl} />
        </div>
      )}
      <dl className="tk-sum">
        <dt>Free</dt>
        <dd className="num">
          {amount(free ?? 0, side === 'buy' ? 2 : 8)} {side === 'buy' ? ins.quote : ins.base}
        </dd>
        <dt>Value</dt>
        <dd className="num">{q ? `${amount(q.value, 2)} ${ins.quote}` : '—'}</dd>
        <dt>Fee, est.</dt>
        <dd className="num">{q ? `${amount(q.fee, 4)} ${ins.quote}` : '—'}</dd>
      </dl>
      {(t.blocked ?? check.error) && (
        <p className="error-text" role="alert" data-testid="ticket-error">
          {t.blocked ?? check.error}
        </p>
      )}
      <button
        type="button"
        className={`btn tk-send ${side}`}
        disabled={!q || sending || t.blocked !== null}
        data-testid="ticket-send"
        onClick={() => void send()}
      >
        {q ? `${word} ${amount(q.qty)} ${ins.base} · Paper` : `${word} · Paper`}
      </button>
    </div>
  );
}
