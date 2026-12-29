import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { SourceTag } from '../DataSourceSearch';
import { displaySymbol } from '../../data';
import { amount, held, orderName, priceText, signed, type Held } from '../../trade/lines';
import { orderPrice, type Instrument, type Order } from '../../trade/types';
import type { Trading } from '../../trade/useTrading';
import { Icon } from '../icons';
import { Modal } from '../ui';
import { AccountMenu, ExchangeNotes } from './AccountMenu';
import './trade.css';

type Tab = 'positions' | 'orders' | 'history' | 'balances';

const when = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
const tone = (v: number) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
const point = (v: string) => v.replace(',', '.').trim();

function SideChip({ side, perp }: { side: Order['side']; perp?: boolean }) {
  const word = perp ? (side === 'buy' ? 'long' : 'short') : side;
  return <span className={`side-chip ${side === 'buy' ? 'up' : 'down'}`}>{word}</span>;
}
function Market({ id }: { id: string }) {
  return (
    <td>
      {displaySymbol(id)}
      <SourceTag id={id} />
    </td>
  );
}

/** A value in a table that turns into fields when it is clicked. */
function Editable(p: {
  text: ReactNode;
  label: string;
  testId: string;
  fields: { label: string; value: string }[];
  save(values: string[]): Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string[] | null>(null);
  if (!draft)
    return (
      <button
        type="button"
        className="tp-value num"
        aria-label={p.label}
        data-testid={p.testId}
        onClick={(e) => {
          e.stopPropagation();
          setDraft(p.fields.map((f) => f.value));
        }}
      >
        {p.text}
        <Icon name="pencil" size={11} />
      </button>
    );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void p.save(draft.map(point)).then((ok) => ok && setDraft(null));
  };
  return (
    <form className="tp-edit" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
      {p.fields.map((f, i) => (
        <input
          key={f.label}
          autoFocus={i === 0}
          className="num"
          inputMode="decimal"
          aria-label={f.label}
          placeholder={p.fields.length > 1 ? f.label : undefined}
          value={draft[i]}
          onChange={(e) => setDraft(draft.map((v, k) => (k === i ? e.target.value : v)))}
          onKeyDown={(e) => e.key === 'Escape' && setDraft(null)}
        />
      ))}
      <button type="submit" className="btn small">
        Apply
      </button>
    </form>
  );
}

function PositionRow({ h, t, onSymbol }: { h: Held; t: Trading; onSymbol(id: string): void }) {
  const [more, setMore] = useState(false);
  const { account, liquidation } = t.state;
  const ins = h.instrument;
  const price = t.prices[h.id];
  const pl = price === undefined ? null : h.profit(price);
  const perp = h.margin !== null;
  const mode = account?.margins[h.id];
  const level = (role: Order['role']) => {
    const o = account?.open.find(
      (x) => x.instrument.id === h.id && x.role === role && x.side !== h.side && !x.fixed,
    );
    return (o && orderPrice(o.kind)) ?? '';
  };
  const tp = level('takeprofit');
  const sl = level('stoploss');
  const dead = liquidation[h.key];
  const act = (fn: () => void) => (e: { stopPropagation(): void }) => {
    e.stopPropagation();
    setMore(false);
    fn();
  };
  return (
    <tr onClick={() => onSymbol(h.id)} data-testid={`position-${h.key}`}>
      <Market id={h.id} />
      <td>
        {perp ? <SideChip side={h.side} perp /> : <span className="muted">Spot</span>}
        {perp && (
          <span className="muted">
            {' '}
            {mode
              ? [
                  mode.leverage && `${amount(mode.leverage)}x`,
                  mode.cross === null ? '' : mode.cross ? 'cross' : 'isolated',
                ]
                  .filter(Boolean)
                  .join(' ')
              : t.exchange.account
                ? ''
                : '10x isolated'}
          </span>
        )}
      </td>
      <td className="num">{amount(h.qty)}</td>
      <td className="num">{priceText(h.entry, ins)}</td>
      <td className="num">{price === undefined ? '—' : priceText(price, ins)}</td>
      <td className="num tp-liq">{dead ? priceText(dead, ins) : '—'}</td>
      <td className="num">{h.margin ? amount(h.margin, 2) : '—'}</td>
      <td className={`num ${tone(pl ?? 0)}`} data-testid={`pl-${h.key}`}>
        {pl === null
          ? '—'
          : `${signed(pl)} ${ins.quote} (${signed((pl / (h.margin || h.cost)) * 100)}%)`}
      </td>
      <td className="num">
        {t.can.guard && !t.locked ? (
          <Editable
            text={
              tp || sl ? (
                <>
                  <span className="up">{tp ? priceText(tp, ins) : '—'}</span>
                  {' / '}
                  <span className="down">{sl ? priceText(sl, ins) : '—'}</span>
                </>
              ) : (
                'Add'
              )
            }
            label="Change take profit and stop loss"
            testId={`protect-${h.key}`}
            fields={[
              { label: 'TP', value: tp },
              { label: 'SL', value: sl },
            ]}
            save={([a, b]) => t.protect(h.key, a || null, b || null)}
          />
        ) : (
          [tp, sl].map((v) => (v ? priceText(v, h.instrument) : '—')).join(' / ')
        )}
      </td>
      <td className="tp-act">
        <span className="tp-buttons" hidden={t.locked}>
          {more && (
            <>
              {[25, 50, 75].map((n) => (
                <button
                  key={n}
                  type="button"
                  className="btn small"
                  data-testid={`close-${n}-${h.key}`}
                  onClick={act(() => t.close(h.key, n))}
                >
                  {n}%
                </button>
              ))}
              {perp && (
                <button
                  type="button"
                  className="btn small"
                  data-testid={`reverse-${h.key}`}
                  onClick={act(() => t.reverse(h.key))}
                >
                  Reverse
                </button>
              )}
            </>
          )}
          <button
            type="button"
            className="btn small"
            disabled={price === undefined && !t.exchange.account}
            data-testid={`close-${h.key}`}
            onClick={act(() => t.close(h.key))}
          >
            Close
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close a part or reverse"
            aria-expanded={more}
            data-testid={`more-${h.key}`}
            onClick={(e) => {
              e.stopPropagation();
              setMore(!more);
            }}
          >
            <Icon name={more ? 'chevronRight' : 'chevronDown'} size={14} />
          </button>
        </span>
      </td>
    </tr>
  );
}

function OrderRow({ o, t, onSymbol }: { o: Order; t: Trading; onSymbol(id: string): void }) {
  const ins = o.instrument;
  const now = orderPrice(o.kind) ?? '';
  const marks = [
    o.reduce_only && o.role === 'entry' ? 'Reduce only' : '',
    o.tif === 'post' ? 'Post only' : '',
  ].filter(Boolean);
  return (
    <tr onClick={() => onSymbol(ins.id)} data-testid={`order-${o.id}`}>
      <Market id={ins.id} />
      <td>
        <SideChip side={o.side} />
      </td>
      <td>
        {orderName(o)}
        {marks.length > 0 && <span className="muted"> {marks.join(', ')}</span>}
      </td>
      <td className="num">
        {o.role === 'entry' && !o.fixed && !t.locked ? (
          <Editable
            text={
              Number(o.filled) > 0
                ? `${amount(o.qty)} (${amount(o.filled ?? 0)} filled)`
                : amount(o.qty)
            }
            label={`Change size ${o.qty}`}
            testId={`order-size-${o.id}`}
            fields={[{ label: 'New size', value: o.qty }]}
            save={([v]) => t.amend(o, now, v)}
          />
        ) : (
          amount(o.qty)
        )}
      </td>
      <td className="num">
        {o.fixed || t.locked ? (
          now ? (
            priceText(now, ins)
          ) : (
            '—'
          )
        ) : (
          <Editable
            text={
              priceText(now, ins) +
              (o.kind.type === 'stop_limit' ? ` → ${priceText(o.kind.price, ins)}` : '')
            }
            label={`Change price ${now}`}
            testId={`order-price-${o.id}`}
            fields={[{ label: 'New price', value: now }]}
            save={([v]) => t.amend(o, v ?? '')}
          />
        )}
      </td>
      <td className="num">
        {o.take_profit || o.stop_loss
          ? [o.take_profit, o.stop_loss].map((v) => (v ? priceText(v, ins) : '—')).join(' / ')
          : ''}
      </td>
      <td className="tp-act">
        <button
          type="button"
          className="icon-btn"
          hidden={t.locked}
          aria-label="Cancel order"
          data-testid={`cancel-${o.id}`}
          onClick={(e) => {
            e.stopPropagation();
            t.cancel(o);
          }}
        >
          <Icon name="close" size={15} />
        </button>
      </td>
    </tr>
  );
}

/** The orders of one grid as one row that opens. */
function GridRows(p: {
  id: number | string;
  orders: Order[];
  t: Trading;
  onSymbol(id: string): void;
}) {
  const { id, orders, t } = p;
  const [open, setOpen] = useState(false);
  const first = orders[0] as Order;
  const at = orders.map((o) => Number(orderPrice(o.kind)));
  const ins: Instrument = first.instrument;
  return (
    <>
      <tr onClick={() => p.onSymbol(ins.id)} data-testid={`grid-${id}`}>
        <Market id={ins.id} />
        <td>
          <SideChip side={first.side} />
        </td>
        <td>
          <button
            type="button"
            className="tp-value"
            aria-expanded={open}
            data-testid={`grid-open-${id}`}
            onClick={(e) => {
              e.stopPropagation();
              setOpen(!open);
            }}
          >
            Grid, {orders.length} {orders.length === 1 ? 'order' : 'orders'}
            <Icon name={open ? 'chevronUp' : 'chevronDown'} size={13} />
          </button>
        </td>
        <td className="num">
          {amount(Number(orders.reduce((s, o) => s + Number(o.qty), 0).toPrecision(12)))}
        </td>
        <td className="num">
          {priceText(Math.min(...at), ins)} – {priceText(Math.max(...at), ins)}
        </td>
        <td />
        <td className="tp-act">
          <button
            type="button"
            className="btn small"
            hidden={t.locked}
            data-testid={`grid-cancel-${id}`}
            onClick={(e) => {
              e.stopPropagation();
              t.cancelGrid(id);
            }}
          >
            Cancel grid
          </button>
        </td>
      </tr>
      {open && orders.map((o) => <OrderRow key={o.id} o={o} t={t} onSymbol={p.onSymbol} />)}
    </>
  );
}

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <table className="log">
      <thead>
        <tr>
          {head.map((h, i) => (
            // A leading # marks a column of numbers.
            <th key={i} className={h.startsWith('#') ? 'num' : ''}>
              {h.replace('#', '')}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

const OUTCOME = {
  sending: 'On its way',
  accepted: 'Sent',
  rejected: 'Refused',
  unknown: 'Not confirmed',
  dismissed: 'Given up',
} as const;

/** The orders that went out from here. What the exchange did with them later is at the exchange. */
function Sent({ t, onSymbol }: { t: Trading; onSymbol(id: string): void }) {
  const { history, symbolOf } = t.exchange;
  if (history.length === 0) return <p className="empty">No orders sent yet.</p>;
  return (
    <Table head={['Time (UTC)', 'Market', 'Order', 'Status']}>
      {history.map((e) => {
        const id = symbolOf(e.market);
        return (
          <tr key={e.id} onClick={() => onSymbol(id)}>
            <td className="tp-time">{when(e.at)}</td>
            <Market id={id} />
            <td>{e.what}</td>
            <td>
              {OUTCOME[e.state]}
              {(e.reason ?? e.note) && <span className="muted"> {e.reason ?? e.note}</span>}
            </td>
          </tr>
        );
      })}
    </Table>
  );
}

/** Account, positions and orders. */
export function TradePanel({ t, onSymbol }: { t: Trading; onSymbol(id: string): void }) {
  const [tab, setTab] = useState<Tab>('positions');
  const [resetting, setResetting] = useState(false);
  const { status, account, reserved, free } = t.state;

  const { exchange } = t;
  const at = exchange.account;
  const { loadHistory } = exchange;
  const seen = exchange.state;
  useEffect(() => {
    if (at && tab === 'history') loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- again after every look at the account
  }, [at?.id, tab, seen]);

  if (at && (status !== 'ready' || !account))
    return (
      <div className="trade" data-testid="trade-panel">
        <div className="tp-bar">
          <AccountMenu t={t} />
        </div>
        <p className="empty">{exchange.problem ?? 'Loading…'}</p>
      </div>
    );
  if (status === 'loading') return <p className="empty">Loading…</p>;
  if (status !== 'ready' || !account)
    return (
      <div className="bp-empty">
        <p>
          <b>
            {status === 'off' ? 'Trade from the chart' : 'The paper account could not be read.'}
          </b>
        </p>
        <button type="button" className="btn primary" data-testid="paper-start" onClick={t.start}>
          {status === 'off' ? 'Start paper trading' : 'Start a new one'}
        </button>
        <AccountMenu t={t} />
      </div>
    );

  const positions = held(account);
  const grids = new Map<number | string, Order[]>();
  for (const o of account.open)
    if (o.grid != null) grids.set(o.grid, [...(grids.get(o.grid) ?? []), o]);
  const singles = account.open.filter((o) => o.grid == null);

  // The summary is in one currency: that of the market on the chart, if the account has it.
  const wanted = t.instrument?.quote;
  const ccy = wanted && account.cash[wanted] ? wanted : (Object.keys(account.cash)[0] ?? 'USDT');
  const mine = positions.filter((h) => h.instrument.quote === ccy);
  const result = (h: Held) => h.profit(t.prices[h.id] ?? h.entry);
  const open = mine.reduce((s, h) => s + result(h), 0);
  const margin = mine.reduce((s, h) => s + (h.margin ?? 0), 0);
  // Coins that are held were paid for; the margin of a position still belongs to the cash.
  const coins = mine.reduce((s, h) => s + (h.margin === null ? h.cost : 0), 0);
  const equity = Number(account.cash[ccy] ?? 0) + coins + open;
  const stat = (label: string, value: string, id: string, cls = '') => (
    <div>
      <dt>{label}</dt>
      <dd className={`num ${cls}`} data-testid={`account-${id}`}>
        {value}
      </dd>
    </div>
  );

  const tabBtn = (id: Tab, label: string, n = 0) => (
    <button
      type="button"
      className={tab === id ? 'active' : ''}
      aria-pressed={tab === id}
      data-testid={`trade-${id}`}
      onClick={() => setTab(id)}
    >
      {label}
      {n > 0 && <span className="count">{n}</span>}
    </button>
  );

  return (
    <div className="trade" data-testid="trade-panel">
      <div className="tp-bar">
        <AccountMenu t={t} />
        <div className="seg">
          {tabBtn('positions', 'Positions', positions.length)}
          {tabBtn('orders', 'Orders', account.open.length)}
          {tabBtn('history', 'History')}
          {tabBtn('balances', 'Balances')}
        </div>
        <span className="spacer" />
        <dl className="tp-stats">
          {at
            ? stat('Balance', `${amount(account.cash[ccy] ?? 0, 2)} ${ccy}`, 'equity')
            : stat('Equity', `${amount(equity, 2)} ${ccy}`, 'equity')}
          {stat('Free', amount(free[ccy] ?? 0, 2), 'free')}
          {margin > 0 && stat('Margin', amount(margin, 2), 'margin')}
          {stat('Open P/L', signed(open), 'pl', tone(open))}
        </dl>
        {tab === 'orders' && account.open.length > 1 && !t.locked && (
          <button type="button" className="btn small" onClick={t.cancelAll}>
            Cancel all
          </button>
        )}
        {tab === 'balances' && !at && (
          <button
            type="button"
            className="btn small"
            data-testid="paper-reset"
            onClick={() => setResetting(true)}
          >
            Reset
          </button>
        )}
      </div>
      <ExchangeNotes t={t} />
      {'partial' in t.state && t.state.partial === true && (
        <div className="acc-note" role="status">
          <span>There is more in this account than Openwick can show.</span>
        </div>
      )}
      <div className="tp-body">
        {tab === 'positions' &&
          (positions.length === 0 ? (
            <p className="empty">No open positions.</p>
          ) : (
            <Table
              head={[
                'Market',
                'Side',
                '#Size',
                '#Entry',
                '#Price',
                '#Liquidation',
                '#Margin',
                '#P/L',
                '#TP / SL',
                '',
              ]}
            >
              {positions.map((h) => (
                <PositionRow key={h.key} h={h} t={t} onSymbol={onSymbol} />
              ))}
            </Table>
          ))}
        {tab === 'orders' &&
          (account.open.length === 0 ? (
            <p className="empty">No open orders.</p>
          ) : (
            <Table head={['Market', 'Side', 'Type', '#Size', '#Price', '#TP / SL', '']}>
              {[...grids].map(([id, orders]) => (
                <GridRows key={`g${id}`} id={id} orders={orders} t={t} onSymbol={onSymbol} />
              ))}
              {singles.map((o) => (
                <OrderRow key={o.id} o={o} t={t} onSymbol={onSymbol} />
              ))}
            </Table>
          ))}
        {tab === 'history' && at && <Sent t={t} onSymbol={onSymbol} />}
        {tab === 'history' &&
          !at &&
          (account.history.length === 0 ? (
            <p className="empty">No history yet.</p>
          ) : (
            <Table
              head={['Time (UTC)', 'Market', 'Side', 'Type', '#Size', '#Price', '#P/L', 'Status']}
            >
              {account.history.slice(0, 200).map((o) => (
                <tr key={o.id} onClick={() => onSymbol(o.instrument.id)}>
                  <td className="tp-time">{when(o.updated_ms)}</td>
                  <Market id={o.instrument.id} />
                  <td>
                    <SideChip side={o.side} />
                  </td>
                  <td>{orderName(o)}</td>
                  <td className="num">{amount(o.qty)}</td>
                  <td className="num">
                    {priceText(o.price ?? orderPrice(o.kind) ?? 0, o.instrument)}
                  </td>
                  <td className={`num ${tone(Number(o.pnl ?? 0))}`}>
                    {o.pnl === null ? '' : `${signed(Number(o.pnl))} ${o.instrument.quote}`}
                  </td>
                  <td title={o.reason}>
                    {o.state === 'filled'
                      ? 'Filled'
                      : o.state === 'cancelled'
                        ? 'Cancelled'
                        : 'Rejected'}
                  </td>
                </tr>
              ))}
            </Table>
          ))}
        {tab === 'balances' && (
          <Table head={['Asset', '#Total', '#In orders', '#Free']}>
            {Object.entries(account.cash).map(([c, v]) => (
              <tr key={c} data-testid={`balance-${c}`}>
                <td>{c}</td>
                <td className="num">{amount(v, at ? 8 : 2)}</td>
                <td className="num">{amount(reserved[c] ?? 0, at ? 8 : 2)}</td>
                <td className="num">{amount(free[c] ?? 0, at ? 8 : 2)}</td>
              </tr>
            ))}
            {Object.entries(account.holdings).map(([id, h]) => (
              <tr key={id}>
                <td>
                  {h.instrument.base} <span className="muted">{displaySymbol(id)}</span>
                  <SourceTag id={id} />
                </td>
                <td className="num">{amount(h.qty)}</td>
                <td className="num">{amount(reserved[id] ?? 0)}</td>
                <td className="num">
                  {amount(Number((Number(h.qty) - Number(reserved[id] ?? 0)).toPrecision(12)))}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </div>
      {resetting && (
        <Modal
          title="Reset the paper account?"
          onClose={() => setResetting(false)}
          width={380}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setResetting(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn danger"
                data-testid="paper-reset-confirm"
                onClick={() => {
                  t.reset();
                  setResetting(false);
                }}
              >
                Reset
              </button>
            </>
          }
        >
          <p>Positions, orders and history are deleted. You start again with 10,000.</p>
        </Modal>
      )}
    </div>
  );
}
