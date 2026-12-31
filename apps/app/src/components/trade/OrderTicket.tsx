import { useEffect, useRef, useState, type ReactNode } from 'react';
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
import type { Grid, GridQuote, Intent, Kind, Margin, Quote, Side, Tif } from '../../trade/types';
import type { Trading } from '../../trade/useTrading';
import { useDismiss } from '../ui';
import { AccountMenu, RunsElsewhere, StartTrading, ViewOnly } from './AccountMenu';
import {
  Choice,
  Labelled,
  Menu,
  NumberField,
  PercentSlider,
  Segments,
  valid,
  type MenuOption,
} from './fields';
import './trade.css';

type Type = 'market' | 'limit' | 'stop' | 'grid';
type StopType = 'stop' | 'stop_limit' | 'trail';
type Unit = 'base' | 'quote' | 'margin';
type Spread = 'even' | 'top' | 'bottom';
/** The two buttons. In a spot market long is buy and short is sell. */
type Dir = 'long' | 'short';
const DIRS = ['long', 'short'] as const;

const STOPS: readonly MenuOption<StopType>[] = [
  { id: 'stop', title: 'Stop market', note: 'A market order when the price gets there.' },
  { id: 'stop_limit', title: 'Stop limit', note: 'A limit order when the price gets there.' },
  { id: 'trail', title: 'Trailing stop', note: 'Follows the price at a distance.' },
];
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

const UNIT = 'openwick.ticket.unit';
const savedUnit = (): Unit | null => {
  const v = window.localStorage.getItem(UNIT);
  return v === 'base' || v === 'quote' || v === 'margin' ? v : null;
};

/** Buy or sell the market of the focused chart. */
export function OrderTicket(p: { t: Trading; symbol: string; onSymbol(id: string): void }) {
  const { t, symbol } = p;
  const { instrument: ins, state } = t;
  if (state.status === 'off')
    return (
      <div className="tk-empty">
        <StartTrading t={t} id="paper-start-ticket" />
        <p className="muted">Paper: real prices, invented money.</p>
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
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, () => setOpen(false), open);
  const most = t.exchange.account ? (t.exchange.maxLeverage(symbol) ?? Infinity) : 125;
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
        <div
          ref={box}
          className="tk-x"
          onClick={() => setOpen(true)}
          onFocus={() => setOpen(true)}
          onBlur={(e) => !box.current?.contains(e.relatedTarget) && setOpen(false)}
        >
          <NumberField
            label="Leverage"
            bare
            value={text ?? (now.leverage === null ? '' : String(Number(now.leverage)))}
            unit="x"
            testId="ticket-leverage"
            onChange={setText}
            onDone={() => {
              done();
              setOpen(false);
            }}
          />
          {open && (
            <div className="tk-xs" role="group" aria-label="Leverage">
              {LEVERAGES.filter((n) => n <= most).map((n) => (
                <button
                  key={n}
                  type="button"
                  className={n === Number(text ?? now.leverage) ? 'active' : ''}
                  data-testid={`ticket-leverage-${n}`}
                  // The field keeps the focus, so what was typed is not sent as well.
                  onPointerDown={(e) => e.preventDefault()}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpen(false);
                    if (cross === null) setText(String(n));
                    else if (n === Number(now.leverage)) setText(null);
                    else send({ leverage: String(n), cross });
                  }}
                >
                  {n}x
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
/** One click each; anything else can be typed. */
const LEVERAGES = [1, 2, 3, 5, 10, 15, 20, 25, 50, 75, 100, 125];
const UNKNOWN: Margin = { leverage: null, cross: null };

function Form({ t, symbol, onSymbol }: { t: Trading; symbol: string; onSymbol(id: string): void }) {
  const ins = t.instrument as NonNullable<Trading['instrument']>;
  const perp = ins.perp === true;
  const last = t.prices[symbol] ?? 0;
  const [closes, setCloses] = useState(false);
  const closing = perp && closes;
  const [type, setType] = useState<Type>('market');
  const [stopType, setStopType] = useState<StopType>('stop');
  const [prices, setPrices] = useState<DraftPrices>({});
  const [trail, setTrail] = useState('1');
  const [size, setSize] = useState('');
  /** Part of what is available, from the slider. Then nothing is typed. */
  const [part, setPart] = useState<number | null>(null);
  const [ownUnit, setOwnUnit] = useState(savedUnit);
  const [protect, setProtect] = useState(false);
  const [inPercent, setInPercent] = useState(false);
  const [tif, setTif] = useState<Tif>('gtc');
  const [count, setCount] = useState('10');
  const [spread, setSpread] = useState<Spread>('even');
  const [factor, setFactor] = useState('2');
  /** The button under the pointer: the chart shows that order. */
  const [aim, setAim] = useState<Dir | null>(null);
  const [sending, setSending] = useState(false);
  /** The order is drawn on the chart from the first change until it is sent. */
  const [drawn, setDrawn] = useState(false);

  // The margin only decides the size of a futures position that is opened.
  const wanted = ownUnit ?? (perp ? 'margin' : 'base');
  const unit: Unit = wanted === 'margin' && (!perp || closing) ? 'quote' : wanted;
  const sideOf = (d: Dir): Side => ((d === 'long') === closing ? 'sell' : 'buy');

  const set = (key: DraftField, v: string) => {
    setDrawn(true);
    setPrices((x) => ({ ...x, [key]: v }));
  };
  const resize = (v: string) => {
    setDrawn(true);
    setPart(null);
    setSize(v);
  };
  const field = (key: DraftField, label: string, right?: ReactNode) => (
    <Labelled label={label} right={right}>
      <NumberField
        label={label}
        bare
        value={prices[key] ?? ''}
        unit={key === 'from' || key === 'to' ? undefined : ins.quote}
        testId={`ticket-${key}`}
        onChange={(v) => set(key, v)}
      />
    </Labelled>
  );

  // ---------------------------------------------------------------- the order, once for each button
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
  const ownLeverage = t.state.account?.margins[symbol]?.leverage;
  const leverage = perp ? Number(ownLeverage ?? 10) : 1;
  /** An exchange may not say which leverage is on. */
  const known = !perp || !!ownLeverage || t.can.estimates;
  const canProtect = t.can.protect && !closing;
  const from = Number(prices.from);
  const to = Number(prices.to);
  const entry = grid
    ? (from + to) / 2 || last
    : Number((limitPrice && prices.price) || (triggered && prices.trigger)) || last;
  const pricesThere =
    (!grid || (valid(prices.from ?? '') && valid(prices.to ?? ''))) &&
    (!limitPrice || valid(prices.price ?? '')) &&
    (!triggered || valid(prices.trigger ?? ''));

  const order = (dir: Dir): Order => {
    const side = sideOf(dir);
    const buy = side === 'buy';
    /** TP and SL are typed as prices or as a distance in percent. Selling coins leaves nothing to protect. */
    const level = (key: 'tp' | 'sl'): string | null => {
      const v = prices[key] ?? '';
      if (!canProtect || !protect || !valid(v) || (!perp && !buy)) return null;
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
      reduce_only: closing,
    };
    const intent = (value: string, u: Intent['size']['unit']): Intent => ({
      ...common,
      kind,
      size: { unit: u, value },
      tif: type === 'limit' ? tif : 'gtc',
      // Take profit and stop loss orders make room for a sale by hand.
      close: !perp && !buy,
    });
    const max = t.preview({
      ...intent('100', 'percent'),
      kind: limitPrice && pricesThere && type === 'limit' ? kind : { type: 'market' },
      take_profit: null,
      stop_loss: null,
      tif: 'gtc',
    }).quote;
    const base: Order = { dir, side, tp, sl, max, atOnce: 0, send: null, why: null };
    if (!pricesThere || (part === null && !valid(size))) return base;
    if (closing && !max) return { ...base, why: 'Nothing to close.' };
    if (part === null && unit === 'margin' && !known)
      return { ...base, why: 'Choose the margin mode and leverage first.' };

    if (!grid) {
      const r = t.preview(part === null ? intent(size, unit) : intent(String(part), 'percent'));
      const q = r.quote;
      if (!q) return { ...base, why: r.error ?? null };
      // What is shown is what is sent, also when the price moves in between.
      const final = part === null ? intent(size, unit) : intent(q.qty, 'base');
      return { ...base, quote: q, send: () => t.place(final) };
    }

    let total: Grid['total'] = { unit, value: size || '0' };
    if (part !== null) {
      const room = (Number(closing ? max?.qty : max?.free) * part) / 100 || 0;
      const coins = closing || (!perp && !buy);
      // Room for the fees, which count on the whole position.
      const v = coins ? room : room / (1 + leverage * 0.001);
      const digits = coins ? 8 : /USD|EUR/.test(ins.quote) ? 2 : 6;
      const value = decimal(Math.floor(v * 10 ** digits) / 10 ** digits);
      total = { unit: coins ? 'base' : perp ? 'margin' : 'quote', value };
    }
    const f = Number(factor) || 1;
    const g: Grid = {
      ...common,
      from: prices.from || '0',
      to: prices.to || '0',
      count: Math.min(1000, Math.floor(Number(count)) || 0),
      total,
      skew: spread === 'even' ? '1' : decimal(Number((spread === 'top' ? f : 1 / f).toFixed(6))),
      tif: tif === 'post' ? 'post' : 'gtc',
    };
    const r = t.previewGrid(g);
    if (!r.quote) return { ...base, why: r.error ?? null };
    // The range is on the wrong side of the price for this button: that would be one market order.
    if (r.quote.at_once === r.quote.rungs.length)
      return {
        ...base,
        why: `For this, the range has to be ${buy ? 'below' : 'above'} the price.`,
      };
    return { ...base, grid: r.quote, atOnce: r.quote.at_once, send: () => t.placeGrid(g) };
  };
  const orders = { long: order('long'), short: order('short') };

  // ---------------------------------------------------------------- the same order on the chart
  /** What the prices look like: a limit below the price buys, a stop above it buys, and so on. */
  const guess = (): Dir => {
    if (closing) return orders.long.max || !orders.short.max ? 'long' : 'short';
    if (!orders.long.send !== !orders.short.send) return orders.long.send ? 'long' : 'short';
    if (triggered) return entry >= last ? 'long' : 'short';
    if (limitPrice || grid) return entry <= last ? 'long' : 'short';
    return 'long';
  };
  const likely = guess();
  const focus = orders[aim ?? likely];
  /** `moved`: a line that is being dragged is somewhere else. */
  const draw = (moved: DraftPrices = {}) =>
    draftLines({
      instrument: ins,
      side: focus.side,
      prices: {
        ...(limitPrice ? { price: prices.price } : {}),
        ...(triggered ? { trigger: prices.trigger } : {}),
        ...(grid ? { from: prices.from, to: prices.to } : {}),
        ...(focus.tp ? { tp: focus.tp } : {}),
        ...(focus.sl ? { sl: focus.sl } : {}),
        ...moved,
      },
      qty: Number((focus.quote ?? focus.grid)?.qty ?? 0),
      entry: Number(focus.grid?.average ?? focus.quote?.price ?? entry),
      rungs: focus.grid?.rungs ?? [],
      colors: t.colors,
    });
  const lines = drawn ? draw() : [];
  const { tp, sl } = focus;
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
  const range = (above: boolean) => {
    const d = above ? 1 : -1;
    return { from: onTick(last * (1 + d * 0.01), ins), to: onTick(last * (1 + d * 0.05), ins) };
  };
  const above = entry > last;
  const changeType = (v: Type, stop = stopType) => {
    setType(v);
    setDrawn(true);
    setStopType(stop);
    // Opening: above the price, for a long. Closing a long: below it.
    const up = !(closing && likely === 'long');
    const off = (p: number) => onTick(last * (1 + (up ? p : -p)), ins);
    setPrices((x) => ({
      ...x,
      ...(v === 'limit' && !x.price ? { price: onTick(last, ins) } : {}),
      ...(v === 'stop' && !x.trigger ? { trigger: off(0.01) } : {}),
      ...(v === 'stop' && stop === 'stop_limit' && !x.price ? { price: off(0.011) } : {}),
      ...(v === 'grid' && !x.from && !x.to ? range(closing && likely === 'long') : {}),
    }));
  };
  const slide = (v: number) => {
    setDrawn(true);
    setSize('');
    setPart(v > 0 ? v : null);
  };
  const send = async (o: Order) => {
    if (!o.send || t.blocked || sending) return;
    setSending(true);
    if (await o.send()) {
      setSize('');
      setPart(null);
      setDrawn(false);
    }
    setSending(false);
  };

  // ---------------------------------------------------------------- what is shown
  const digits = /USD|EUR/.test(ins.quote) ? 2 : 8;
  const units: MenuOption<Unit>[] = [
    {
      id: 'base',
      title: `By quantity · ${ins.base}`,
      note: 'Enter how many coins.',
      coin: ins.base,
    },
    ...(perp && !closing
      ? [
          {
            id: 'margin' as const,
            title: `By cost · ${ins.quote}`,
            note: 'Enter the margin to use. Leverage makes the position larger.',
            coin: ins.quote,
          },
        ]
      : []),
    {
      id: 'quote',
      title: `By nominal value · ${ins.quote}`,
      note: perp
        ? 'Enter the value of the position. Leverage makes the margin smaller.'
        : 'Enter how much to spend or to sell for.',
      coin: ins.quote,
    },
  ];
  const unitName = { base: 'Quantity', margin: 'Cost', quote: 'Nominal value' }[unit];
  const unitCoin = unit === 'base' ? ins.base : ins.quote;
  const inUnit = (q: Quote | undefined): string => {
    if (!q || !known) return '—';
    if (unit === 'base') return amount(q.qty);
    return amount((unit === 'margin' ? q.margin : q.value) ?? 0, digits);
  };
  /** Where the slider is when the size was typed. */
  const share = (): number => {
    const m = focus.max;
    const all = m && Number(unit === 'base' ? m.qty : unit === 'margin' ? m.margin : m.value);
    return all && valid(size) ? (Number(size) / all) * 100 : 0;
  };
  const words: Record<Dir, string> = !perp
    ? { long: 'Buy', short: 'Sell' }
    : closing
      ? { long: 'Close long', short: 'Close short' }
      : { long: 'Open long', short: 'Open short' };
  const held = (d: Dir) => (orders[d].max ? `${amount(orders[d].max.qty)} ${ins.base}` : null);
  const free = (d: Dir) => orders[d].max?.free ?? 0;
  const available = closing
    ? DIRS.flatMap((d) => (held(d) ? [`${held(d)} ${d}`] : [])).join(' · ') || 'Nothing to close'
    : `${amount(free('long') || free('short'), digits)} ${ins.quote}` +
      (perp || !held('short') ? '' : ` · ${held('short')}`);

  return (
    <div className="ticket" data-testid="ticket">
      <AccountMenu t={t} />
      <RunsElsewhere t={t} />
      <ViewOnly t={t} />
      <div className="tk-market">
        <b title={displaySymbol(symbol)}>{displaySymbol(symbol)}</b>
        <SourceTag id={symbol} />
        <Markets symbol={symbol} onSymbol={onSymbol} demo={t.demo} />
      </div>
      {perp && t.can.leverage && <Leverage t={t} symbol={symbol} />}
      {perp && (
        <Segments
          label="Open or close"
          value={closing ? 'close' : 'open'}
          options={[
            ['open', 'Open'],
            ['close', 'Close'],
          ]}
          testId={(v) => `ticket-${v}`}
          onChange={(v) => setCloses(v === 'close')}
        />
      )}
      <div className="tk-types" role="group" aria-label="Order type">
        {(['market', 'limit'] as const).map((v) => (
          <button
            key={v}
            type="button"
            className={type === v ? 'active' : ''}
            aria-pressed={type === v}
            data-testid={`ticket-${v}`}
            onClick={() => changeType(v)}
          >
            {v === 'market' ? 'Market' : 'Limit'}
          </button>
        ))}
        {t.can.stops && (
          <Menu
            label="Stop order"
            value={type === 'stop' ? stopType : null}
            options={STOPS}
            testId="ticket-stop"
            onChange={(v) => changeType('stop', v)}
          >
            {type === 'stop' ? STOPS.find((x) => x.id === stopType)?.title : 'Stop'}
          </Menu>
        )}
        <button
          type="button"
          className={grid ? 'active' : ''}
          aria-pressed={grid}
          data-testid="ticket-grid"
          onClick={() => changeType('grid')}
        >
          Grid
        </button>
      </div>
      <div className="tk-label">
        <span>{closing ? 'Position' : 'Available'}</span>
        <b className="num" data-testid="ticket-available">
          {available}
        </b>
      </div>
      {triggered && field('trigger', 'Trigger price')}
      {limitPrice && field('price', 'Price')}
      {!limitPrice && !triggered && !grid && type === 'market' && (
        <Labelled label="Price">
          <div className="tk-field tk-live" title="Market price">
            <i />
            <span className="num" data-testid="ticket-last">
              {priceText(last, ins)}
            </span>
            <small>{ins.quote}</small>
          </div>
        </Labelled>
      )}
      {type === 'stop' && stopType === 'trail' && (
        <Labelled label="Distance">
          <NumberField
            label="Distance"
            bare
            value={trail}
            unit="%"
            testId="ticket-trail"
            onChange={setTrail}
          />
        </Labelled>
      )}
      {grid && (
        <>
          <div className="tk-pair">
            {field('from', 'From')}
            {field(
              'to',
              'To',
              <button
                type="button"
                className="tk-link"
                data-testid="ticket-range"
                title={`Put the range ${above ? 'below' : 'above'} the price`}
                onClick={() => {
                  setDrawn(true);
                  setPrices((x) => ({ ...x, ...range(!above) }));
                }}
              >
                {above ? 'Above price' : 'Below price'}
              </button>,
            )}
          </div>
          <div className="tk-pair">
            <Labelled label="Orders">
              <NumberField
                label="Orders"
                bare
                value={count}
                testId="ticket-count"
                onChange={setCount}
              />
            </Labelled>
            <Labelled label="Sizes">
              <Choice
                label="Sizes"
                value={spread}
                options={SPREADS}
                testId="ticket-spread"
                onChange={(v: Spread) => setSpread(v)}
              />
            </Labelled>
          </div>
          {spread !== 'even' && (
            <Labelled label="Largest order">
              <NumberField
                label="Largest order"
                bare
                value={factor}
                unit="x the smallest"
                testId="ticket-factor"
                onChange={setFactor}
              />
            </Labelled>
          )}
        </>
      )}
      <Labelled label={grid ? `Total ${unitName.toLowerCase()}` : unitName}>
        <div className={`tk-size${part === null ? '' : ' part'}`}>
          <NumberField
            label={unitName}
            bare
            value={size}
            placeholder={part === null ? '0' : `${part}%`}
            testId="ticket-size"
            onChange={resize}
          />
          <Menu
            label="Enter the size by"
            value={unit}
            options={units}
            className="tk-unit"
            testId="ticket-unit"
            onChange={(v) => {
              setOwnUnit(v);
              window.localStorage.setItem(UNIT, v);
              setSize('');
            }}
          >
            {unitCoin}
          </Menu>
        </div>
      </Labelled>
      <PercentSlider value={part ?? share()} onChange={slide} />
      {(canProtect || type === 'limit' || grid) && (
        <div className="tk-row">
          {canProtect && (
            <label className="tk-check">
              <input
                type="checkbox"
                checked={protect}
                data-testid="ticket-protect"
                onChange={(e) => setProtect(e.target.checked)}
              />
              TP / SL
            </label>
          )}
          {canProtect && protect && (
            <button
              type="button"
              className="tk-link"
              data-testid="ticket-tpsl-unit"
              aria-label="Price or percent"
              onClick={() => {
                setInPercent(!inPercent);
                setPrices((x) => ({ ...x, tp: '', sl: '' }));
              }}
            >
              {inPercent ? 'Percent' : 'Price'}
            </button>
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
      {t.blocked && (
        <p className="error-text" role="alert" data-testid="ticket-error">
          {t.blocked}
        </p>
      )}
      <div className="tk-go">
        {DIRS.map((d) => {
          const o = orders[d];
          const q = o.quote ?? o.grid;
          const cost = q && known ? (closing || !perp ? q.value : q.margin) : null;
          return (
            <div key={d}>
              <button
                type="button"
                className={`btn tk-send ${d}`}
                disabled={!o.send || sending || t.blocked !== null}
                data-testid={`ticket-${d}`}
                onPointerEnter={() => setAim(d)}
                onPointerLeave={() => setAim(null)}
                onClick={() => void send(o)}
              >
                {words[d]}
              </button>
              {o.why && !t.blocked ? (
                <p className="tk-why" data-testid={`ticket-${d}-why`}>
                  {o.why}
                </p>
              ) : (
                <dl>
                  <dt>{closing || !perp ? 'Value' : 'Cost'}</dt>
                  <dd className="num" data-testid={`ticket-${d}-cost`}>
                    {cost ? amount(cost, digits) : '—'}
                  </dd>
                  <dt>Max</dt>
                  <dd className="num" title={unitCoin} data-testid={`ticket-${d}-max`}>
                    {inUnit(o.max)}
                  </dd>
                  {perp && !closing && t.can.estimates && (
                    <>
                      <dt title="Estimated liquidation price">Liq.</dt>
                      <dd className="num" data-testid={`ticket-${d}-liquidation`}>
                        {q?.liquidation ? priceText(q.liquidation, ins) : '—'}
                      </dd>
                    </>
                  )}
                </dl>
              )}
              {o.atOnce > 0 && (
                <p className="tk-why warn">
                  {o.atOnce === 1 ? '1 order fills' : `${o.atOnce} orders fill`} at once.
                </p>
              )}
            </div>
          );
        })}
      </div>
      {(focus.quote ?? focus.grid) && (
        <dl className="tk-sum">
          <dt>Quantity</dt>
          <dd className="num" data-testid="ticket-qty">
            {amount((focus.quote ?? focus.grid)!.qty)} {ins.base}
          </dd>
          <dt>Nominal value</dt>
          <dd className="num" data-testid="ticket-value">
            {amount((focus.quote ?? focus.grid)!.value, digits)} {ins.quote}
          </dd>
          {focus.grid && (
            <>
              <dt>Average entry</dt>
              <dd className="num" data-testid="ticket-average">
                {priceText(focus.grid.average, ins)}
              </dd>
            </>
          )}
          {t.can.estimates && (
            <>
              <dt>Fee, est.</dt>
              <dd className="num">
                {amount((focus.quote ?? focus.grid)!.fee, 4)} {ins.quote}
              </dd>
            </>
          )}
        </dl>
      )}
    </div>
  );
}

/** What one of the two buttons would do. */
interface Order {
  dir: Dir;
  side: Side;
  tp: string | null;
  sl: string | null;
  /** The largest one possible. */
  max: Quote | undefined;
  quote?: Quote;
  grid?: GridQuote;
  /** Orders of a grid that would fill immediately. */
  atOnce: number;
  /** Null: not possible now. */
  send: (() => Promise<boolean>) | null;
  /** The reason, when something was entered. */
  why: string | null;
}
