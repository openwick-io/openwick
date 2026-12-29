import { useRef, useState } from 'react';
import { accountWord } from '../../trade/broker';
import type { Trading } from '../../trade/useTrading';
import { Icon } from '../icons';
import { useDismiss } from '../ui';

/** Which account is traded with: paper, or one at a broker. */
export function AccountMenu({ t }: { t: Trading }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, () => setOpen(false), open);
  const { broker } = t;
  const now = broker.account;
  /** Only the desktop app knows brokers: not the website, and not the Android app. */
  const desktop = broker.overview !== null;
  const pick = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  const item = (id: string | null, name: string, note: string, live = false) => (
    <button
      key={id ?? 'paper'}
      type="button"
      role="menuitemradio"
      aria-checked={(now?.id ?? null) === id}
      className={(now?.id ?? null) === id ? 'active' : ''}
      data-testid={`account-${id ?? 'paper'}`}
      onClick={pick(() => broker.choose(id))}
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
        <b>{now ? now.name : 'Paper'}</b>
        {(now || t.demo) && <small>{now ? accountWord(now) : 'Demo data'}</small>}
        <Icon name="chevronDown" size={13} />
      </button>
      {open && (
        <div className="acc-list" role="menu">
          {item(null, 'Paper', 'Invented money')}
          {broker.overview?.accounts.map((a) =>
            item(a.id, a.name, accountWord(a), a.env === 'live'),
          )}
          <hr />
          {now && (
            <button
              type="button"
              role="menuitem"
              data-testid="account-settings"
              onClick={pick(() => broker.open(now.id))}
            >
              Account settings
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            disabled={!desktop || t.demo}
            data-testid="account-connect"
            onClick={pick(() => broker.open())}
          >
            <span>Connect broker</span>
            {!desktop && <small>Desktop app</small>}
          </button>
        </div>
      )}
    </div>
  );
}

/** What the user has to know or do before trading goes on. */
export function BrokerNotes({ t }: { t: Trading }) {
  const { broker } = t;
  const { account: a, info } = broker;
  if (!a || !info) return null;
  return (
    <>
      {broker.questions.map((q) => (
        <div key={q.id} className="acc-note warn" role="alert" data-testid="broker-question">
          <span>
            Not confirmed: <b>{q.what}</b>. Look at {info.name}.
          </span>
          <button type="button" className="btn small" onClick={broker.checkAgain}>
            Check again
          </button>
          <button
            type="button"
            className="btn small"
            data-testid="broker-unlock"
            onClick={() => broker.dismiss(q.id)}
          >
            It is not there
          </button>
        </div>
      ))}
      {broker.problem && broker.state.status === 'ready' && (
        <div className="acc-note" role="status">
          <span>Not up to date: {broker.problem}</span>
        </div>
      )}
    </>
  );
}

/** An account that may only be looked at: leads to where that is changed. */
export function ViewOnly({ t }: { t: Trading }) {
  const a = t.broker.account;
  if (!a || a.trading || (a.env === 'live' && !t.broker.overview?.live_orders)) return null;
  return (
    <button
      type="button"
      className="btn"
      data-testid="broker-view-only"
      onClick={() => t.broker.open(a.id)}
    >
      Turn on trading
    </button>
  );
}
