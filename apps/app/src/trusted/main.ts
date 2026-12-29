/**
 * The window for API keys and confirmations (`apps/app/src-tauri/src/broker.rs`). On purpose without React, without
 * the app's code and without anything from the internet: what this page shows comes from the Rust side only.
 */
import { invoke } from '@tauri-apps/api/core';
import '../styles.css';
import './trusted.css';
import type { Account, BrokerInfo, Show } from '../trade/broker-types';

type Page =
  | { page: 'connect'; broker: string | null; account: string | null }
  | { page: 'account'; account: string }
  | { page: 'confirm'; id: string; account: Account; broker: string; show: Show };
interface State {
  page: Page | null;
  brokers: BrokerInfo[];
  accounts: Account[];
  live_orders: boolean;
}

/** Text only: nothing is ever read as HTML. */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  set: Partial<Omit<HTMLElementTagNameMap[K], 'children'>> = {},
  ...children: (Node | string | false | null)[]
): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), set);
  e.append(...children.filter((c): c is Node | string => !!c));
  return e;
}
const page = document.getElementById('page') as HTMLElement;
const show = (...children: (Node | string | false | null)[]) =>
  page.replaceChildren(...children.filter((c): c is Node | string => !!c));
const why = (e: unknown) => (typeof e === 'string' ? e : 'This did not work.');
const close = () => void invoke('trusted_close');

const id = (e: HTMLElement, testId: string) => {
  e.dataset.testid = testId;
  return e;
};
const button = (text: string, testId: string, cls: string, run: (b: HTMLButtonElement) => void) => {
  const b = el('button', { type: 'button', className: `btn ${cls}`, textContent: text });
  b.onclick = () => run(b);
  id(b, testId);
  return b;
};
const row = (label: string, input: HTMLElement) => el('label', { className: 'row' }, label, input);
const text = (testId: string, set: Partial<HTMLInputElement> = {}) => {
  const i = el('input', { autocomplete: 'off', spellcheck: false, ...set });
  id(i, testId);
  return i;
};
const mode = (env: Account['env'], ...rest: string[]) =>
  el(
    'div',
    { className: 'mode' },
    el('b', {
      className: env,
      textContent: env === 'live' ? 'Real money' : 'Broker demo',
    }),
    rest.filter(Boolean).join(' · '),
  );
/** Buttons are off while it runs, and an error is shown above them. */
async function busy(b: HTMLButtonElement, error: HTMLElement, run: () => Promise<void>) {
  const label = b.textContent;
  b.disabled = true;
  b.textContent = 'Checking…';
  error.textContent = '';
  try {
    await run();
  } catch (e) {
    error.textContent = why(e);
  }
  b.disabled = false;
  b.textContent = label;
}
const problem = () => {
  const p = el('p', { className: 'error-text' });
  p.setAttribute('role', 'alert');
  return id(p, 'trusted-error');
};

function pick(s: State) {
  const list = el('div', { className: 'brokers' });
  for (const b of s.brokers) {
    const tags = [b.spot && 'Spot', b.futures && 'Futures', b.demo && 'Demo'].filter(Boolean);
    const item = el(
      'button',
      { type: 'button' },
      b.name,
      el('span', { className: 'tags', textContent: tags.join(' · ') }),
    );
    item.onclick = () => connect(s, b, null);
    list.append(id(item, `broker-${b.id}`));
  }
  show(
    el('h1', { textContent: 'Connect broker' }),
    list,
    el('p', {
      className: 'note',
      textContent: 'Built from the official documentation. Not tried with a real account yet.',
    }),
  );
}

function connect(s: State, b: BrokerInfo, account: Account | null) {
  let env: Account['env'] = account?.env ?? (b.demo ? 'demo' : 'live');
  const secret = { type: 'password' } as const;
  const key = text('trusted-key');
  const priv = text('trusted-secret', secret);
  const pass = text('trusted-passphrase', secret);
  const name = text('trusted-name', { value: '', placeholder: b.name, maxLength: 40 });
  const error = problem();
  const seg = el('div', { className: 'seg' });
  const hint = el('p', { className: 'note' });
  const kinds = [
    ['demo', 'Broker demo'],
    ['live', 'Real money'],
  ] as const;
  const draw = () => {
    seg.replaceChildren(
      ...kinds.map(([v, label]) => {
        const one = el('button', {
          type: 'button',
          textContent: label,
          className: env === v ? 'active' : '',
          disabled: v === 'demo' && !b.demo,
          title: v === 'demo' && !b.demo ? `Not built for ${b.name} yet` : '',
        });
        one.setAttribute('aria-pressed', String(env === v));
        one.onclick = () => {
          env = v;
          draw();
        };
        return id(one, `trusted-${v}`);
      }),
    );
    hint.textContent =
      env === 'demo'
        ? `Make an API key in the demo mode of ${b.name}, with trading on and withdrawals off.`
        : `Make an API key at ${b.name} with trading on and withdrawals off.` +
          (s.live_orders ? '' : ' Real accounts are view only in this version.');
  };
  draw();
  const back = account ? close : () => pick(s);
  const submit = () =>
    busy(send, error, async () => {
      await invoke('trusted_connect', {
        entered: {
          broker: b.id,
          env,
          name: name.value.trim() || b.name,
          key: key.value,
          secret: priv.value,
          passphrase: pass.value,
          account: account?.id ?? null,
        },
      });
      await load();
    });
  const send = button('Connect', 'trusted-connect', 'primary', () => undefined);
  send.type = 'submit';
  const form = el(
    'form',
    { className: 'page' },
    el('h1', { textContent: account ? `New key for ${account.name}` : b.name }),
    account ? mode(account.env, b.name) : seg,
    hint,
    row('API key', key),
    row('Secret', priv),
    b.passphrase && row('Passphrase', pass),
    !account && row('Name', name),
    el('p', { className: 'note', textContent: 'Saved on this device only.' }),
    error,
    el('footer', {}, button(account ? 'Cancel' : 'Back', 'trusted-back', '', back), send),
  );
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!send.disabled) void submit();
  };
  show(form);
  key.focus();
}

function account(s: State, a: Account) {
  const b = s.brokers.find((x) => x.id === a.broker) as BrokerInfo;
  const live = a.env === 'live';
  const locked = live && !s.live_orders;
  const name = text('account-name', { value: a.name, maxLength: 40 });
  const trading = el('input', { type: 'checkbox', checked: a.trading, disabled: locked });
  id(trading, 'account-trading');
  const max = text('account-max', { value: a.max_value ?? '', inputMode: 'decimal' });
  max.placeholder = live ? 'For example 500' : 'No limit';
  const ask = el('select');
  id(ask, 'account-ask');
  const choices: [Account['ask'], string][] = [
    ['all', 'Every order and change'],
    ['orders', 'Orders, not when moving them'],
    ...(live ? [] : [['never', 'Never'] as [Account['ask'], string]]),
  ];
  ask.append(...choices.map(([value, t]) => el('option', { value, textContent: t })));
  ask.value = a.ask;
  const error = problem();
  const rights = el('p', { className: 'note' });
  invoke<{ trade: boolean | null; withdraw: boolean | null }>('trusted_rights', { account: a.id })
    .then((r) => {
      rights.textContent = [
        r.trade === false ? 'This key cannot trade.' : '',
        r.withdraw === null
          ? `Make sure withdrawals are off for this key. ${b.name} does not tell Openwick.`
          : r.withdraw
            ? 'This key can withdraw. Make one without that right.'
            : 'Withdrawals are off for this key.',
      ]
        .filter(Boolean)
        .join(' ');
    })
    .catch((e: unknown) => (rights.textContent = why(e)));
  const remove = button('Disconnect', 'account-remove', '', (btn) => {
    // A second click, in the same place, says yes.
    if (btn.dataset.sure)
      return void busy(btn, error, () => invoke('trusted_remove', { account: a.id }));
    btn.dataset.sure = '1';
    btn.className = 'btn danger';
    btn.textContent = 'Really disconnect?';
    error.textContent = `The key is removed from this device. Open orders stay at ${b.name}.`;
  });
  const save = button(
    'Save',
    'account-save',
    'primary',
    (btn) =>
      void busy(btn, error, async () => {
        const change: Account = {
          ...a,
          name: name.value.trim() || a.name,
          trading: trading.checked,
          max_value: max.value.trim().replace(',', '.') || null,
          ask: ask.value as Account['ask'],
        };
        await invoke('trusted_save', { account: change });
        close();
      }),
  );
  show(
    el('h1', { textContent: a.name }),
    mode(a.env, b.name),
    el('label', { className: 'check' }, 'Trading', trading),
    locked &&
      el('p', {
        className: 'note',
        textContent: 'View only: orders with real money are not switched on in this version.',
      }),
    live &&
      !locked &&
      el('p', {
        className: 'warn',
        textContent: `Orders go straight to ${b.name}. You can lose money.`,
      }),
    !locked && row('Largest order, in the currency of the market', max),
    !locked && row('Ask before', ask),
    row('Name', name),
    rights,
    error,
    el(
      'footer',
      {},
      remove,
      button('New key', 'account-key', '', () => connect(s, b, a)),
      save,
    ),
  );
}

function confirm(p: Extract<Page, { page: 'confirm' }>) {
  const live = p.account.env === 'live';
  const lines = el('dl');
  for (const [k, v] of p.show.lines)
    lines.append(el('dt', { textContent: k }), el('dd', { className: 'num', textContent: v }));
  const answer = (yes: boolean) => {
    for (const b of document.querySelectorAll('button')) b.disabled = true;
    void invoke('trusted_answer', { id: p.id, yes }).catch(close);
  };
  const no = button('Cancel', 'confirm-no', '', () => answer(false));
  const yes = button(live ? 'Send, real money' : 'Send', 'confirm-yes', 'primary', () =>
    answer(true),
  );
  // Not by accident: a click or key that was meant for the window before does nothing.
  yes.disabled = true;
  setTimeout(() => (yes.disabled = false), 700);
  show(
    mode(p.account.env, p.broker, p.account.name === p.broker ? '' : p.account.name),
    id(el('h1', { textContent: p.show.title }), 'confirm-title'),
    p.show.lines.length > 0 && lines,
    ...p.show.warnings.map((w) => el('p', { className: 'warn', textContent: w })),
    el('footer', {}, no, yes),
  );
  no.focus();
}

async function load() {
  const s = await invoke<State>('trusted_state');
  const p = s.page;
  if (!p) return close();
  if (p.page === 'confirm') return confirm(p);
  if (p.page === 'account') {
    const a = s.accounts.find((x) => x.id === p.account);
    return a ? account(s, a) : close();
  }
  const b = s.brokers.find((x) => x.id === p.broker);
  return b ? connect(s, b, null) : pick(s);
}

document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: light)').matches
  ? 'light'
  : 'dark';
window.addEventListener('keydown', (e) => e.key === 'Escape' && close());
load().catch((e: unknown) => show(el('p', { className: 'error-text', textContent: why(e) })));
