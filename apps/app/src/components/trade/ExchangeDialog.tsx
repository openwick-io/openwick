import { useEffect, useRef, useState, type FormEvent } from 'react';
import { accountWord, toMarket } from '../../trade/exchange';
import type { Account, ExchangeInfo, Rights } from '../../trade/exchange-types';
import type { Exchange } from '../../trade/useExchange';
import { Modal } from '../ui';
import { Segments } from './fields';

const why = (e: unknown) =>
  typeof e === 'string' ? e : e instanceof Error ? e.message : 'This did not work.';

/** Connects an exchange, or shows the settings of an account. */
export function ExchangeDialog({ x, symbol }: { x: Exchange; symbol: string }) {
  const [newKey, setNewKey] = useState(false);
  const id = x.dialog?.account ?? null;
  useEffect(() => setNewKey(false), [id]);
  if (!x.dialog || !x.overview) return null;
  const account = x.overview.accounts.find((a) => a.id === id) ?? null;
  if (id && !account) return null;
  if (account && !newKey)
    return <Settings key={id} x={x} account={account} onNewKey={() => setNewKey(true)} />;
  return <Connect key={`key ${id}`} x={x} account={account} symbol={symbol} />;
}

const KINDS: [Account['env'], string][] = [
  ['demo', 'Demo account'],
  ['live', 'Real money'],
];

/** `account`: its key is replaced. */
function Connect(p: { x: Exchange; account: Account | null; symbol: string }) {
  const { x, account } = p;
  const { exchanges, accounts, live_orders } = x.overview!;
  // The exchange of the chart is the best guess.
  const [id, setId] = useState(
    () => account?.exchange ?? exchanges.find((e) => toMarket(e, p.symbol))?.id ?? null,
  );
  const info = exchanges.find((e) => e.id === id) ?? null;
  return (
    <Modal
      title={account ? `New key for ${account.name}` : 'Connect exchange'}
      width={440}
      outside={false}
      onClose={x.closeDialog}
      testId="exchange-dialog"
    >
      {!account && (
        <div className="xc-list" role="group" aria-label="Exchange">
          {exchanges.map((e) => (
            <button
              key={e.id}
              type="button"
              className={e.id === id ? 'active' : ''}
              aria-pressed={e.id === id}
              data-testid={`exchange-${e.id}`}
              onClick={() => setId(e.id)}
            >
              {e.name}
            </button>
          ))}
        </div>
      )}
      {/* Another exchange: nothing that was typed for the last one may stay. */}
      {info && (
        <KeyForm
          key={info.id}
          x={x}
          info={info}
          account={account}
          liveOrders={live_orders}
          taken={accounts.map((a) => a.name)}
        />
      )}
    </Modal>
  );
}

/** The key is only in these fields: never in the state of the app, and gone when the dialog closes. */
function KeyForm(p: {
  x: Exchange;
  info: ExchangeInfo;
  account: Account | null;
  liveOrders: string[];
  taken: string[];
}) {
  const { x, info, account } = p;
  const [env, setEnv] = useState<Account['env']>(account?.env ?? (info.demo ? 'demo' : 'live'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef<HTMLInputElement>(null);
  const secret = useRef<HTMLInputElement>(null);
  const pass = useRef<HTMLInputElement>(null);
  useEffect(() => key.current?.focus(), []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    let name = info.name;
    for (let n = 2; p.taken.includes(name); n++) name = `${info.name} ${n}`;
    try {
      const done = await x.connect({
        exchange: info.id,
        env,
        name,
        key: key.current?.value.trim() ?? '',
        secret: secret.current?.value.trim() ?? '',
        passphrase: pass.current?.value ?? '',
        account: account?.id ?? null,
      });
      if (done) return;
    } catch (err) {
      setError(why(err));
    }
    setBusy(false);
  };

  return (
    <form className="xc-form" autoComplete="off" onSubmit={(e) => void submit(e)}>
      {!account && (
        <Segments
          label="Kind of account"
          value={env}
          options={KINDS}
          testId={(v) => `connect-${v}`}
          off={(v) => (v === 'demo' && !info.demo ? `Not built for ${info.name} yet` : null)}
          onChange={(v) => setEnv(v)}
        />
      )}
      <label className="xc-row">
        {info.name} API key
        <input
          ref={key}
          data-autofocus
          spellCheck={false}
          autoComplete="off"
          data-testid="connect-key"
        />
      </label>
      <label className="xc-row">
        Secret
        <input ref={secret} type="password" autoComplete="off" data-testid="connect-secret" />
      </label>
      {info.passphrase && (
        <label className="xc-row">
          Passphrase
          <input ref={pass} type="password" autoComplete="off" data-testid="connect-passphrase" />
        </label>
      )}
      <p className="xc-note">
        {env === 'demo'
          ? `Make the key in the demo mode of ${info.name}. Trading on, withdrawals off.`
          : 'Trading on, withdrawals off.'}{' '}
        {env === 'live' &&
          !p.liveOrders.includes(info.id) &&
          'Real accounts of this exchange are view only for now. '}
        The key is kept on this device and only sent to {info.name}.
      </p>
      {error && (
        <p className="error-text" role="alert" data-testid="connect-error">
          {error}
        </p>
      )}
      <button type="submit" className="btn primary" disabled={busy} data-testid="connect-send">
        {busy ? 'Connecting…' : 'Connect'}
      </button>
    </form>
  );
}

const ASK: [Account['ask'], string][] = [
  ['all', 'Every order and change'],
  ['orders', 'Orders, not when moving them'],
  ['never', 'Never'],
];

const rightsText = (r: Rights, name: string) =>
  [
    r.trade === false && 'This key cannot trade.',
    r.withdraw === null
      ? `Make sure withdrawals are off for this key. ${name} does not tell Openwick.`
      : r.withdraw
        ? 'This key can withdraw. Make one without that right.'
        : 'Withdrawals are off for this key.',
  ]
    .filter(Boolean)
    .join(' ');

function Settings(p: { x: Exchange; account: Account; onNewKey(): void }) {
  const { x, account } = p;
  const name = x.overview!.exchanges.find((e) => e.id === account.exchange)?.name ?? '';
  const live = account.env === 'live';
  const locked = live && !x.overview!.live_orders.includes(account.exchange);
  const [a, setA] = useState(account);
  const [max, setMax] = useState(account.max_value ?? '');
  const [rights, setRights] = useState('');
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { rights: read } = x;
  useEffect(() => {
    let off = false;
    read(account.id).then(
      (r) => !off && setRights(rightsText(r, name)),
      (e: unknown) => !off && setRights(why(e)),
    );
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per account
  }, [account.id]);

  const attempt = async (f: () => Promise<boolean>) => {
    setBusy(true);
    setError(null);
    try {
      if (await f()) return x.closeDialog();
    } catch (e) {
      setError(why(e));
    }
    setBusy(false);
  };
  const save = () =>
    void attempt(() =>
      x.save({
        ...a,
        name: a.name.trim() || account.name,
        max_value: max.trim().replace(',', '.') || null,
      }),
    );
  return (
    <Modal
      title={account.name}
      width={400}
      outside={false}
      onClose={x.closeDialog}
      testId="exchange-settings"
      footer={
        <>
          <button
            type="button"
            className={`btn small${sure ? ' danger' : ''}`}
            disabled={busy}
            data-testid="account-remove"
            onClick={() =>
              // A second click, in the same place, says yes.
              sure ? void attempt(() => x.remove(account.id)) : setSure(true)
            }
          >
            {sure ? 'Really disconnect?' : 'Disconnect'}
          </button>
          <button
            type="button"
            className="btn small"
            disabled={busy}
            data-testid="account-key"
            onClick={p.onNewKey}
          >
            New key
          </button>
          <span className="spacer" />
          <button
            type="button"
            className="btn small primary"
            disabled={busy}
            data-testid="account-save"
            onClick={save}
          >
            Save
          </button>
        </>
      }
    >
      <div className="xc-form">
        <p className="xc-note">
          {name} · {accountWord(account)}
        </p>
        <label className="xc-check">
          Trading
          <input
            type="checkbox"
            checked={a.trading}
            disabled={locked}
            data-testid="account-trading"
            onChange={(e) => setA({ ...a, trading: e.target.checked })}
          />
        </label>
        {locked ? (
          <p className="xc-note">View only: real money is not switched on in this version.</p>
        ) : (
          <>
            <label className="xc-row">
              Largest order, in the currency of the market
              <input
                className="num"
                inputMode="decimal"
                value={max}
                placeholder={live ? 'For example 500' : 'No limit'}
                data-testid="account-max"
                onChange={(e) => setMax(e.target.value)}
              />
            </label>
            <label className="xc-row">
              Ask before
              <select
                className="tk-select"
                value={a.ask}
                data-testid="account-ask"
                onChange={(e) => setA({ ...a, ask: e.target.value as Account['ask'] })}
              >
                {ASK.filter(([v]) => !live || v !== 'never').map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <label className="xc-row">
          Name
          <input
            value={a.name}
            maxLength={40}
            data-testid="account-name"
            onChange={(e) => setA({ ...a, name: e.target.value })}
          />
        </label>
        <p className="xc-note" data-testid="account-rights">
          {sure ? `The key is removed from this device. Open orders stay at ${name}.` : rights}
        </p>
        {error && (
          <p className="error-text" role="alert" data-testid="account-error">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
