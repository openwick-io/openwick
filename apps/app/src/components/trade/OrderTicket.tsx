import { useEffect, useRef, useState } from 'react';
import { SourceTag } from '../DataSourceSearch';
import {
  displaySymbol,
  isPerp,
  isTauri,
  makeSymbolId,
  parseSymbolId,
  PERP,
  SOURCES,
  withoutPerp,
} from '../../data';
import { draftLines, type DraftField, type DraftPrices } from '../../trade/draft';
import { decimal, onTick } from '../../trade/instrument';
import { amount, priceText } from '../../trade/lines';
import type { Grid, Intent, Kind, Margin, Side, Tif } from '../../trade/types';
import type { Trading } from '../../trade/useTrading';
import { AccountMenu, ViewOnly } from './AccountMenu';
import { Choice, NumberField, Segments, valid } from './fields';
import './trade.css';

type Type = 'market' | 'limit' | 'stop' | 'grid';
type StopType = 'stop' | 'stop_limit' | 'trail';
type Unit = 'base' | 'quote' | 'margin';
type Spread = 'even' | 'top' | 'bottom';

const TYPES = [
  ['market', 'Market'],
  ['limit', 'Limit'],
  ['stop', 'Stop'],
  ['grid', 'Grid'],
] as const;
const STOPS = [
  ['stop', 'Stop market'],
  ['stop_limit', 'Stop limit'],
  ['trail', 'Trailing stop'],
] as const;
const TIFS = [
  ['gtc', 'Good till cancelled'],
  ['post', 'Post only'],
  ['ioc', 'Immediate or cancel'],
  ['fok', 'Fill or kill'],
] as const;
const SPREADS = [
  ['even', 'Same size'],
  ['top', 'Larger at the top'],
  ['bottom', 'Larger at the bottom'],
] as const;

/** Buy or sell the market of the focused chart. */
export function OrderTicket(p: { t: Trading; symbol: string; onSymbol(id: string): void }) {
  const { t, symbol } = p;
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
        <AccountMenu t={t} />
      </div>
    );
  if (state.status !== 'ready' || !ins)
    return (
      <div className="ticket">
        <AccountMenu t={t} />
        <Markets symbol={symbol} onSymbol={p.onSymbol} demo={t.demo} />
        <p className="empty" data-testid="ticket-waiting">
          {t.blocked ??
            (state.status === 'broken'
              ? 'The paper account could not be read.'
              : state.status === 'ready'
                ? 'Waiting for a price.'
                : 'Loading…')}
        </p>
        <Elsewhere {...p} />
      </div>
    );
  // Another market: nothing of the last order may stay behind.
  return <Form key={symbol} {...p} />;
}

/** The chart shows another exchange than the one of the account. */
function Elsewhere({ t, onSymbol }: { t: Trading; onSymbol(id: string): void }) {
  const to = t.elsewhere;
  if (!to) return null;
  return (
    <button
      type="button"
      className="btn primary"
      data-testid="ticket-elsewhere"
      onClick={() => onSymbol(to)}
    >
      Open {displaySymbol(to)} at {t.exchange.info?.name}
    </button>
  );
}

/** The same market as spot or as a perpetual future. */
function Markets(p: { symbol: string; demo: boolean; onSymbol(id: string): void }) {
  const { symbol, onSymbol } = p;
  const { source, symbol: name } = parseSymbolId(symbol);
  const meta = SOURCES[source];
  if (!meta.perps || meta.perpsOnly) return null;
  return (
    <Segments
      label="Market type"
      value={isPerp(name) ? 'futures' : 'spot'}
      options={[
        ['spot', 'Spot'],
        ['futures', 'Futures'],
      ]}
      testId={(v) => `ticket-${v}`}
      off={(v) =>
        v === 'futures' && meta.appOnly && !p.demo && !isTauri() ? 'Only in the desktop app' : null
      }
      onChange={(v) =>
        onSymbol(makeSymbolId(source, withoutPerp(name) + (v === 'futures' ? PERP : '')))
      }
    />
  );
}

/** Both are sent together. What the exchange does not say has to be chosen first, never guessed. */
function Leverage({ t, symbol }: { t: Trading; symbol: string }) {
  const set = t.state.account?.margins[symbol];
  const now: Margin = set ?? (t.exchange.account ? UNKNOWN : { leverage: '10', cross: false });
  const [text, setText] = useState<string | null>(null);
  const [mode, setMode] = useState<boolean | null>(null);
  const cross = now.cross ?? mode;
  const send = (next: Margin) => {
    if (next.leverage === null || next.cross === null) return;
    void t.setMargin(symbol, next);
    setText(null);
    setMode(null);
  };
  const done = () => {
    if (text === null || !valid(text)) return setText(null);
    if (now.leverage !== null && Number(text) === Number(now.leverage)) return setText(null);
    // Without a mode the number stays until there is one.
    send({ leverage: text, cross });
  };
  return (
    <div className="tk-lev">
      {t.can.marginMode && (
        <Choice
          label="Margin mode"
          value={cross === null ? '' : cross ? 'cross' : 'isolated'}
          testId="ticket-margin-mode"
          options={[
            ...(cross === null ? [['', 'Margin mode'] as ['', string]] : []),
            ['isolated', 'Isolated'],
            ['cross', 'Cross'],
          ]}
          onChange={(v) => {
            if (v === '') return;
            setMode(v === 'cross');
            send({
              leverage: now.leverage ?? (text && valid(text) ? text : null),
              cross: v === 'cross',
            });
          }}
        />
      )}
      {(t.can.marginMode || now.cross !== null) && (
        <NumberField
          label="Leverage"
          value={text ?? (now.leverage === null ? '' : String(Number(now.leverage)))}
          unit="x"
          testId="ticket-leverage"
          onChange={setText}
          onDone={done}
        />
      )}
    </div>
  );
}
const UNKNOWN: Margin = { leverage: null, cross: null };

function Form({ t, symbol, onSymbol }: { t: Trading; symbol: string; onSymbol(id: string): void }) {
  const ins = t.instrument as NonNullable<Trading['instrument']>;
  const perp = ins.perp === true;
  const last = t.prices[symbol] ?? 0;
  const [side, setSide] = useState<Side>('buy');
  const [type, setType] = useState<Type>('market');
  const [stopType, setStopType] = useState<StopType>('stop');
  const [prices, setPrices] = useState<DraftPrices>({});
  const [trail, setTrail] = useState('1');
  const [size, setSize] = useState('');
  const [unit, setUnit] = useState<Unit>('base');
  const [protect, setProtect] = useState(false);
  const [inPercent, setInPercent] = useState(false);
  const [tif, setTif] = useState<Tif>('gtc');
  const [reduce, setReduce] = useState(false);
  const [count, setCount] = useState('10');
  const [spread, setSpread] = useState<Spread>('even');
  const [factor, setFactor] = useState('2');
  /** The range was typed or dragged: changing the side leaves it alone. */
  const [ownRange, setOwnRange] = useState(false);
  const [sending, setSending] = useState(false);
  /** The order is drawn on the chart from the first change until it is sent. */
  const [drawn, setDrawn] = useState(false);

  const buy = side === 'buy';
  const set = (key: DraftField, v: string) => {
    if (key === 'from' || key === 'to') setOwnRange(true);
    setDrawn(true);
    setPrices((x) => ({ ...x, [key]: v }));
  };
  const resize = (v: string) => {
    setDrawn(true);
    setSize(v);
  };
  const field = (key: DraftField, label: string) => (
    <NumberField
      label={label}
      value={prices[key] ?? ''}
      unit={key === 'from' || key === 'to' ? undefined : ins.quote}
      testId={`ticket-${key}`}
      onChange={(v) => set(key, v)}
    />
  );

  // ---------------------------------------------------------------- the order
  const grid = type === 'grid';
  const limitPrice = type === 'limit' || (type === 'stop' && stopType === 'stop_limit');
  const triggered = type === 'stop' && stopType !== 'trail';
  const kind: Kind =
    type === 'limit'
      ? { type, price: prices.price || '0' }
      : type !== 'stop'
        ? { type: 'market' }
        : stopType === 'stop'
          ? { type: 'stop', trigger: prices.trigger || '0' }
          : stopType === 'stop_limit'
            ? { type: 'stop_limit', trigger: prices.trigger || '0', price: prices.price || '0' }
            : { type: 'trail', by: trail || '0' };
  // Spot has nothing to protect when it sells, and an order that only closes has nothing either.
  const canProtect = t.can.protect && (perp || buy) && !(perp && reduce);
  const from = Number(prices.from);
  const to = Number(prices.to);
  const entry = grid
    ? (from + to) / 2 || last
    : Number((limitPrice && prices.price) || (triggered && prices.trigger)) || last;
  /** TP and SL are typed as prices or as a distance in percent. */
  const level = (key: 'tp' | 'sl'): string | null => {
    const v = prices[key] ?? '';
    if (!canProtect || !protect || !valid(v)) return null;
    if (!inPercent) return v;
    const up = (key === 'tp') === buy;
    const at = entry * (1 + ((up ? 1 : -1) * Number(v)) / 100);
    return at > 0 ? onTick(at, ins) : null;
  };
  const tp = level('tp');
  const sl = level('sl');
  const common = {
    instrument: ins,
    side,
    take_profit: tp,
    stop_loss: sl,
    reduce_only: perp && reduce,
  };
  const intent = (value: string, u: Intent['size']['unit']): Intent => ({
    ...common,
    kind,
    size: { unit: u, value },
    tif: type === 'limit' ? tif : 'gtc',
    // Take profit and stop loss orders make room for a sale by hand.
    close: !perp && !buy,
  });
  const f = Number(factor) || 1;
  const gridOrder: Grid = {
    ...common,
    from: prices.from || '0',
    to: prices.to || '0',
    count: Math.min(1000, Math.floor(Number(count)) || 0),
    total: { unit, value: size || '0' },
    skew: spread === 'even' ? '1' : decimal(Number((spread === 'top' ? f : 1 / f).toFixed(6))),
    tif: tif === 'post' ? 'post' : 'gtc',
  };
  const complete =
    valid(size) &&
    (!grid || (valid(prices.from ?? '') && valid(prices.to ?? ''))) &&
    (!limitPrice || valid(prices.price ?? '')) &&
    (!triggered || valid(prices.trigger ?? ''));
  const single = complete && !grid ? t.preview(intent(size, unit)) : {};
  const many = complete && grid ? t.previewGrid(gridOrder) : {};
  const q = single.quote ?? many.quote;
  const error = t.blocked ?? single.error ?? many.error;
  const free = Number(
    t.preview({
      ...intent('100', 'percent'),
      kind: { type: 'market' },
      take_profit: null,
      stop_loss: null,
      reduce_only: false,
      tif: 'gtc',
    }).quote?.free ?? 0,
  );
  const ownLeverage = t.state.account?.margins[symbol]?.leverage;
  const leverage = perp ? Number(ownLeverage ?? 10) : 1;
  /** An exchange may not say which leverage is on. */
  const known = !!ownLeverage || t.can.estimates;

  // ---------------------------------------------------------------- the same order on the chart
  /** `moved`: a line that is being dragged is somewhere else. */
  const draw = (moved: DraftPrices = {}) =>
    draftLines({
      instrument: ins,
      side,
      prices: {
        ...(limitPrice ? { price: prices.price } : {}),
        ...(triggered ? { trigger: prices.trigger } : {}),
        ...(grid ? { from: prices.from, to: prices.to } : {}),
        ...(tp ? { tp } : {}),
        ...(sl ? { sl } : {}),
        ...moved,
      },
      qty: Number(q?.qty ?? 0),
      entry: Number(many.quote?.average ?? single.quote?.price ?? entry),
      rungs: many.quote?.rungs ?? [],
      colors: t.colors,
    });
  const lines = drawn ? draw() : [];
  const latest = useRef({ lines, draw, set, setInPercent, setPrices, inPercent, tp, sl });
  latest.current = { lines, draw, set, setInPercent, setPrices, inPercent, tp, sl };
  const { setDraft } = t;
  const shown = JSON.stringify(lines);
  useEffect(() => {
    setDraft({
      market: symbol,
      lines: latest.current.lines,
      move: (id, price) => {
        const key = id.slice('draft:'.length);
        const moved = latest.current.draw({ [key]: onTick(price, ins) });
        return moved.find((l) => l.id === id) ?? null;
      },
      drop: (id, price) => {
        const key = id.slice('draft:'.length) as DraftField;
        const now = latest.current;
        const at = onTick(price, ins);
        if ((key === 'tp' || key === 'sl') && now.inPercent) {
          // A dragged line is a price: both fields change to prices.
          now.setInPercent(false);
          now.setPrices((x) => ({ ...x, tp: now.tp ?? '', sl: now.sl ?? '', [key]: at }));
        } else now.set(key, at);
      },
    });
  }, [setDraft, symbol, shown, ins]);
  useEffect(() => () => setDraft(null), [setDraft]);

  // ---------------------------------------------------------------- what the controls do
  const range = (s: Side) => {
    const d = s === 'buy' ? -1 : 1;
    return { from: onTick(last * (1 + d * 0.01), ins), to: onTick(last * (1 + d * 0.05), ins) };
  };
  const changeSide = (s: Side) => {
    setSide(s);
    if (!ownRange) setPrices((x) => ({ ...x, ...range(s) }));
  };
  const changeType = (v: Type, stop = stopType) => {
    setType(v);
    setDrawn(true);
    if (v === 'grid' && !size) setUnit('quote');
    setStopType(stop);
    const off = (part: number) => onTick(last * (1 + (buy ? part : -part)), ins);
    setPrices((x) => ({
      ...x,
      ...(v === 'limit' && !x.price ? { price: onTick(last, ins) } : {}),
      ...(v === 'stop' && !x.trigger ? { trigger: off(0.01) } : {}),
      ...(v === 'stop' && stop === 'stop_limit' && !x.price ? { price: off(0.011) } : {}),
      ...(v === 'grid' && !ownRange ? range(side) : {}),
    }));
  };
  const percent = (p: number) => {
    if (!grid) {
      const r = t.preview(intent(String(p), 'percent'));
      setUnit('base');
      resize(r.quote ? String(r.quote.qty) : '');
      return;
    }
    const part = (free * p) / 100;
    // Room for the fees, which count on the whole position.
    const v = !perp && !buy ? part : part / (1 + leverage * 0.001);
    const digits = !perp && !buy ? 8 : /USD|EUR/.test(ins.quote) ? 2 : 6;
    setUnit(perp ? 'margin' : buy ? 'quote' : 'base');
    resize(v > 0 ? decimal(Math.floor(v * 10 ** digits) / 10 ** digits) : '');
  };
  const send = async () => {
    if (!q || error || sending) return;
    setSending(true);
    if (await (grid ? t.placeGrid(gridOrder) : t.place(intent(size, unit)))) {
      setSize('');
      setDrawn(false);
    }
    setSending(false);
  };

  const words = perp ? ({ buy: 'Long', sell: 'Short' } as const) : { buy: 'Buy', sell: 'Sell' };
  const money = (v: string | number, digits = 2) => `${amount(v, digits)} ${ins.quote}`;
  const freeUnit = perp || buy ? ins.quote : ins.base;
  const atOnce = many.quote?.at_once ?? 0;
  const liquidation = q?.liquidation;
  return (
    <div className="ticket" data-testid="ticket">
      <AccountMenu t={t} />
      <ViewOnly t={t} />
      <div className="tk-market">
        <b>{displaySymbol(symbol)}</b>
        <SourceTag id={symbol} />
        <span className="num">{priceText(last, ins)}</span>
      </div>
      <div className="tk-top">
        <Markets symbol={symbol} onSymbol={onSymbol} demo={t.demo} />
        {perp && t.can.leverage && <Leverage t={t} symbol={symbol} />}
      </div>
      <Segments
        label="Side"
        className="tk-side"
        toned
        value={side}
        options={[
          ['buy', words.buy],
          ['sell', words.sell],
        ]}
        testId={(v) => `ticket-${v}`}
        onChange={changeSide}
      />
      <Segments
        label="Order type"
        className="tk-types"
        value={type}
        options={TYPES.filter(([v]) => v !== 'stop' || t.can.stops)}
        testId={(v) => `ticket-${v}`}
        onChange={(v) => changeType(v)}
      />
      {type === 'stop' && (
        <Choice
          label="Kind of stop"
          value={stopType}
          options={STOPS}
          testId="ticket-stop-type"
          onChange={(v) => changeType('stop', v)}
        />
      )}
      {triggered && field('trigger', 'Trigger')}
      {limitPrice && field('price', 'Price')}
      {type === 'stop' && stopType === 'trail' && (
        <NumberField
          label="Distance"
          value={trail}
          unit="%"
          testId="ticket-trail"
          onChange={setTrail}
        />
      )}
      {grid && (
        <>
          <div className="tk-pair">
            {field('from', 'From')}
            {field('to', 'To')}
          </div>
          <div className="tk-pair">
            <NumberField label="Orders" value={count} testId="ticket-count" onChange={setCount} />
            <Choice
              label="Sizes"
              value={spread}
              options={SPREADS}
              testId="ticket-spread"
              onChange={(v: Spread) => setSpread(v)}
            />
          </div>
          {spread !== 'even' && (
            <NumberField
              label="Up to"
              value={factor}
              unit="x"
              testId="ticket-factor"
              onChange={setFactor}
            />
          )}
        </>
      )}
      <div className="tk-size">
        <NumberField
          label={grid ? 'Total' : 'Size'}
          value={size}
          placeholder="0"
          testId="ticket-size"
          onChange={resize}
        />
        <Choice<Unit>
          label="Size in"
          value={unit}
          testId="ticket-unit"
          options={[
            ['base', ins.base],
            ['quote', ins.quote],
            ...(perp ? [['margin', 'Margin'] as const] : []),
          ]}
          onChange={(v) => {
            setUnit(v);
            setSize('');
          }}
        />
      </div>
      <div className="tk-pct">
        {[25, 50, 75, 100].map((n) => (
          <button key={n} type="button" data-testid={`ticket-pct-${n}`} onClick={() => percent(n)}>
            {n}%
          </button>
        ))}
      </div>
      {canProtect && (
        <div className="tk-row">
          <label className="tk-check">
            <input
              type="checkbox"
              checked={protect}
              data-testid="ticket-protect"
              onChange={(e) => setProtect(e.target.checked)}
            />
            Take profit / stop loss
          </label>
          {protect && (
            <button
              type="button"
              className="link"
              data-testid="ticket-tpsl-unit"
              aria-label="Price or percent"
              onClick={() => {
                setInPercent(!inPercent);
                setPrices((x) => ({ ...x, tp: '', sl: '' }));
              }}
            >
              {inPercent ? '%' : 'Price'}
            </button>
          )}
        </div>
      )}
      {canProtect && protect && (
        <div className="tk-pair">
          {(['tp', 'sl'] as const).map((k) => (
            <NumberField
              key={k}
              label={k.toUpperCase()}
              value={prices[k] ?? ''}
              unit={inPercent ? '%' : undefined}
              testId={`ticket-${k}`}
              onChange={(v) => set(k, v)}
            />
          ))}
        </div>
      )}
      {(perp || type === 'limit' || grid) && (
        <div className="tk-row">
          {perp && (
            <label className="tk-check">
              <input
                type="checkbox"
                checked={reduce}
                data-testid="ticket-reduce"
                onChange={(e) => setReduce(e.target.checked)}
              />
              Reduce only
            </label>
          )}
          {(type === 'limit' || grid) && (
            <Choice
              label="Time in force"
              value={grid && tif !== 'post' ? 'gtc' : tif}
              options={grid ? TIFS.slice(0, 2) : TIFS}
              testId="ticket-tif"
              onChange={(v: Tif) => setTif(v)}
            />
          )}
        </div>
      )}
      <dl className="tk-sum">
        <dt>Free</dt>
        <dd className="num">
          {amount(free, freeUnit === ins.quote ? 2 : 8)} {freeUnit}
        </dd>
        <dt>Value</dt>
        <dd className="num" data-testid="ticket-value">
          {q ? money(q.value) : '—'}
        </dd>
        {perp && (
          <>
            <dt>{t.can.estimates ? 'Margin incl. fee' : 'Margin'}</dt>
            <dd className="num" data-testid="ticket-margin">
              {q?.margin && known ? money(q.margin) : '—'}
            </dd>
          </>
        )}
        {grid && (
          <>
            <dt>Average entry</dt>
            <dd className="num" data-testid="ticket-average">
              {many.quote ? priceText(many.quote.average, ins) : '—'}
            </dd>
          </>
        )}
        {perp && t.can.estimates && (
          <>
            <dt>Liquidation, est.</dt>
            <dd className="num" data-testid="ticket-liquidation">
              {liquidation ? priceText(liquidation, ins) : '—'}
            </dd>
          </>
        )}
        {t.can.estimates && (
          <>
            <dt>Fee, est.</dt>
            <dd className="num">{q ? money(q.fee, 4) : '—'}</dd>
          </>
        )}
      </dl>
      {atOnce > 0 && !error && (
        <p className="tk-warn" data-testid="ticket-at-once">
          {atOnce === 1 ? '1 order fills' : `${atOnce} orders fill`} at once: the price is already
          there.
        </p>
      )}
      {error && (
        <p className="error-text" role="alert" data-testid="ticket-error">
          {error}
        </p>
      )}
      <button
        type="button"
        className={`btn tk-send ${side}`}
        disabled={!q || sending || t.blocked !== null}
        data-testid="ticket-send"
        onClick={() => void send()}
      >
        {!q
          ? `${words[side]} · ${t.word}`
          : grid
            ? `${words[side]} ${amount(q.qty)} ${ins.base} in ${many.quote?.rungs.length} orders · ${t.word}`
            : `${words[side]} ${amount(q.qty)} ${ins.base} · ${t.word}`}
      </button>
    </div>
  );
}
