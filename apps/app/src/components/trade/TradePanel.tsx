import { SourceTag } from '../DataSourceSearch';
import { useState } from 'react';
import { displaySymbol } from '../../data';
import { orderPrice, type Order } from '../../trade/types';
import { amount, orderName, priceText, type Trading } from '../../trade/useTrading';
import { Icon } from '../icons';
import { Modal } from '../ui';
import './trade.css';

type Tab = 'positions' | 'orders' | 'history' | 'balances';

const when = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${amount(Math.abs(v), 2)}`;
const tone = (v: number) => (v > 0 ? 'up' : v < 0 ? 'down' : '');

function SideChip({ side }: { side: Order['side'] }) {
  return <span className={`side-chip ${side === 'buy' ? 'up' : 'down'}`}>{side}</span>;
}

/** Click the price to change it. */
function PriceCell({ o, t }: { o: Order; t: Trading }) {
  const now = orderPrice(o.kind) ?? '';
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null)
    return (
      <button
        type="button"
        className="link num"
        aria-label={`Change price ${now}`}
        data-testid={`order-price-${o.id}`}
        onClick={(e) => {
          e.stopPropagation();
          setDraft(now);
        }}
      >
        {priceText(now, o.instrument)}
      </button>
    );
  return (
    <form
      className="tp-edit"
      onClick={(e) => e.stopPropagation()}
      onSubmit={(e) => {
        e.preventDefault();
        void t.amend(o, draft.replace(',', '.')).then((ok) => ok && setDraft(null));
      }}
    >
      <input
        autoFocus
        className="num"
        inputMode="decimal"
        aria-label="New price"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setDraft(null)}
      />
      <button type="submit" className="btn small">
        Apply
      </button>
    </form>
  );
}

/** Account, positions and orders. */
export function TradePanel({ t, onSymbol }: { t: Trading; onSymbol(id: string): void }) {
  const [tab, setTab] = useState<Tab>('positions');
  const [resetting, setResetting] = useState(false);
  const { status, account, reserved } = t.state;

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
      </div>
    );

  const holdings = Object.entries(account.holdings);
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
        <span className="tp-account">Paper{t.demo ? ' · Demo data' : ''}</span>
        <div className="seg">
          {tabBtn('positions', 'Positions', holdings.length)}
          {tabBtn('orders', 'Orders', account.open.length)}
          {tabBtn('history', 'History')}
          {tabBtn('balances', 'Balances')}
        </div>
        <span className="spacer" />
        {account.open.length > 1 && (
          <button type="button" className="btn small" onClick={t.cancelAll}>
            Cancel all
          </button>
        )}
        {tab === 'balances' && (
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
      <div className="tp-body">
        {tab === 'positions' &&
          (holdings.length === 0 ? (
            <p className="empty">No open positions.</p>
          ) : (
            <table className="log">
              <thead>
                <tr>
                  <th>Market</th>
                  <th className="num">Size</th>
                  <th className="num">Entry</th>
                  <th className="num">Price</th>
                  <th className="num">P/L</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {holdings.map(([id, h]) => {
                  const price = t.prices[id];
                  const pl = price === undefined ? null : price * Number(h.qty) - Number(h.cost);
                  return (
                    <tr key={id} onClick={() => onSymbol(id)} data-testid={`position-${id}`}>
                      <td>
                        {displaySymbol(id)}
                        <SourceTag id={id} />
                      </td>
                      <td className="num">{amount(h.qty)}</td>
                      <td className="num">
                        {priceText(Number(h.cost) / Number(h.qty), h.instrument)}
                      </td>
                      <td className="num">
                        {price === undefined ? '—' : priceText(price, h.instrument)}
                      </td>
                      <td className={`num ${tone(pl ?? 0)}`}>
                        {pl === null
                          ? '—'
                          : `${signed(pl)} ${h.instrument.quote} (${signed((pl / Number(h.cost)) * 100)}%)`}
                      </td>
                      <td className="tp-act">
                        <button
                          type="button"
                          className="btn small"
                          disabled={price === undefined}
                          data-testid={`close-${id}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            t.close(id);
                          }}
                        >
                          Close
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ))}
        {tab === 'orders' &&
          (account.open.length === 0 ? (
            <p className="empty">No open orders.</p>
          ) : (
            <table className="log">
              <thead>
                <tr>
                  <th>Market</th>
                  <th>Side</th>
                  <th>Type</th>
                  <th className="num">Size</th>
                  <th className="num">Price</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {account.open.map((o) => (
                  <tr key={o.id} onClick={() => onSymbol(o.instrument.id)}>
                    <td>
                      {displaySymbol(o.instrument.id)}
                      <SourceTag id={o.instrument.id} />
                    </td>
                    <td>
                      <SideChip side={o.side} />
                    </td>
                    <td>{orderName(o)}</td>
                    <td className="num">{amount(o.qty)}</td>
                    <td className="num">
                      <PriceCell o={o} t={t} />
                    </td>
                    <td className="tp-act">
                      <button
                        type="button"
                        className="icon-btn"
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
                ))}
              </tbody>
            </table>
          ))}
        {tab === 'history' &&
          (account.history.length === 0 ? (
            <p className="empty">No history yet.</p>
          ) : (
            <table className="log">
              <thead>
                <tr>
                  <th>Time (UTC)</th>
                  <th>Market</th>
                  <th>Side</th>
                  <th>Type</th>
                  <th className="num">Size</th>
                  <th className="num">Price</th>
                  <th className="num">P/L</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {account.history.slice(0, 200).map((o) => (
                  <tr key={o.id} onClick={() => onSymbol(o.instrument.id)}>
                    <td className="tp-time">{when(o.updated_ms)}</td>
                    <td>
                      {displaySymbol(o.instrument.id)}
                      <SourceTag id={o.instrument.id} />
                    </td>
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
              </tbody>
            </table>
          ))}
        {tab === 'balances' && (
          <table className="log">
            <thead>
              <tr>
                <th>Asset</th>
                <th className="num">Total</th>
                <th className="num">In orders</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(account.cash).map(([ccy, v]) => (
                <tr key={ccy} data-testid={`balance-${ccy}`}>
                  <td>{ccy}</td>
                  <td className="num">{amount(v, 2)}</td>
                  <td className="num">{amount(reserved[ccy] ?? 0, 2)}</td>
                </tr>
              ))}
              {holdings.map(([id, h]) => (
                <tr key={id}>
                  <td>
                    {h.instrument.base} <span className="muted">{displaySymbol(id)}</span>
                    <SourceTag id={id} />
                  </td>
                  <td className="num">{amount(h.qty)}</td>
                  <td className="num">{amount(reserved[id] ?? 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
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
