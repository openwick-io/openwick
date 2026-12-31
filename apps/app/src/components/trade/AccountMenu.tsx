import { useRef, useState } from 'react';
import { accountWord } from '../../trade/exchange';
import type { Trading } from '../../trade/useTrading';
import { Icon } from '../icons';
import { useDismiss } from '../ui';

/** The two ways to begin. Also leads to accounts that are already connected. */
export function StartTrading({ t, id = 'paper-start' }: { t: Trading; id?: string }) {
  return (
    <div className="acc-start">
      <button type="button" className="btn primary" data-testid={id} onClick={t.start}>
        New paper account
      </button>
      <ConnectExchange t={t} />
      {t.exchange.overview?.accounts.map((a) => (
        <button
          key={a.id}
          type="button"
          className="btn"
          data-testid={`account-${a.id}`}
          onClick={() => t.exchange.choose(a.id)}
        >
          {a.name} · {accountWord(a)}
        </button>
      ))}
    </div>
  );
}

export function ConnectExchange({ t, small }: { t: Trading; small?: boolean }) {
  // Only the desktop app can: not the website, and not the Android app.
  const off = t.demo
    ? 'Not with demo data'
    : t.exchange.overview
      ? null
      : 'Only in the desktop app';
  return (
    <button
      type="button"
      className={`btn${small ? ' small' : ''}`}
      disabled={off !== null}
      title={off ?? undefined}
      data-testid="account-connect"
      onClick={() => t.exchange.open()}
    >
      Connect exchange
    </button>
  );
}

/** Which account is traded with. A menu only when there is something to choose. */
export function AccountMenu({ t }: { t: Trading }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, () => setOpen(false), open);
  const { exchange } = t;
  const now = exchange.account;
  const accounts = exchange.overview?.accounts ?? [];
  const face = (
    <>
      <b>{now ? now.name : 'Paper'}</b>
      {(now || t.demo) && <small>{now ? accountWord(now) : 'Demo data'}</small>}
    </>
  );
  if (t.demo || accounts.length === 0)
    return (
      <div className="acc">
        <span className="acc-now" data-testid="account-menu">
          {face}
        </span>
      </div>
    );
  const item = (id: string | null, name: string, note: string, live = false) => (
    <button
      key={id ?? 'paper'}
      type="button"
      role="menuitemradio"
      aria-checked={(now?.id ?? null) === id}
      className={(now?.id ?? null) === id ? 'active' : ''}
      data-testid={`account-${id ?? 'paper'}`}
      onClick={() => {
        setOpen(false);
        exchange.choose(id);
      }}
    >
      <span>{name}</span>
      <small className={live ? 'down' : ''}>{note}</small>
    </button>
  );
  return (
    <div className="acc" ref={ref}>
      <button
        type="button"
        className={`acc-now${now?.env === 'live' ? ' live' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="account-menu"
        onClick={() => setOpen(!open)}
      >
        {face}
        <Icon name="chevronDown" size={13} />
      </button>
      {open && (
        <div className="acc-list" role="menu">
          {item(null, 'Paper', 'Invented money')}
          {accounts.map((a) => item(a.id, a.name, accountWord(a), a.env === 'live'))}
        </div>
      )}
    </div>
  );
}

/** Next to the account in the Trade tab: its settings, and one more exchange. */
export function AccountTools({ t }: { t: Trading }) {
  const a = t.exchange.account;
  return (
    <>
      {a && (
        <button
          type="button"
          className="icon-btn acc-gear"
          aria-label="Account settings"
          title="Account settings"
          data-testid="account-settings"
          onClick={() => t.exchange.open(a.id)}
        >
          <Icon name="settings" size={15} />
        </button>
      )}
      {a ? (
        <button
          type="button"
          className="icon-btn acc-gear"
          aria-label="Connect exchange"
          title="Connect exchange"
          data-testid="account-connect"
          onClick={() => t.exchange.open()}
        >
          <Icon name="plus" size={15} />
        </button>
      ) : (
        <ConnectExchange t={t} small />
      )}
    </>
  );
}

/** Another device runs the paper account. Any order here takes over as well. */
export function RunsElsewhere({ t }: { t: Trading }) {
  if (!t.away) return null;
  return (
    <div className="acc-note" role="status" data-testid="paper-away">
      <span>Runs on {t.away}</span>
      <button type="button" className="btn small" data-testid="paper-take" onClick={t.takeOver}>
        Trade here
      </button>
    </div>
  );
}

/** What the user has to know or do before trading goes on. */
export function ExchangeNotes({ t }: { t: Trading }) {
  const { exchange } = t;
  const { account: a, info } = exchange;
  if (!a || !info) return null;
  return (
    <>
      {exchange.questions.map((q) => (
        <div key={q.id} className="acc-note warn" role="alert" data-testid="exchange-question">
          <span>
            Not confirmed: <b>{q.what}</b>. Look at {info.name}.
          </span>
          <button type="button" className="btn small" onClick={exchange.checkAgain}>
            Check again
          </button>
          <button
            type="button"
            className="btn small"
            data-testid="exchange-unlock"
            onClick={() => exchange.dismiss(q.id)}
          >
            It is not there
          </button>
        </div>
      ))}
      {exchange.problem && exchange.state.status === 'ready' && (
        <div className="acc-note" role="status">
          <span>Not up to date: {exchange.problem}</span>
        </div>
      )}
    </>
  );
}

/** An account that may only be looked at. A real one needs a limit first, so it leads to the settings. */
export function ViewOnly({ t }: { t: Trading }) {
  const a = t.exchange.account;
  if (
    !a ||
    a.trading ||
    (a.env === 'live' && !t.exchange.overview?.live_orders.includes(a.exchange))
  )
    return null;
  return (
    <button
      type="button"
      className="btn"
      data-testid="exchange-view-only"
      onClick={() =>
        a.env === 'live'
          ? t.exchange.open(a.id)
          : void t.exchange.save({ ...a, trading: true }).catch(() => t.exchange.open(a.id))
      }
    >
      Turn on trading
    </button>
  );
}
