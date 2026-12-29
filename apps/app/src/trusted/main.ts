/**
 * The window for confirmations (`apps/app/src-tauri/src/exchange.rs`). On purpose without React, without
 * the app's code and without anything from the internet: what this page shows comes from the Rust side only.
 */
import { invoke } from '@tauri-apps/api/core';
import '../styles.css';
import './trusted.css';
import type { Account, Show } from '../trade/exchange-types';

interface Question {
  id: string;
  account: Account;
  exchange: string;
  show: Show;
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
const button = (text: string, testId: string, cls: string, run: () => void) => {
  const b = el('button', { type: 'button', className: `btn ${cls}`, textContent: text });
  b.onclick = run;
  id(b, testId);
  return b;
};
const mode = (env: Account['env'], ...rest: string[]) =>
  el(
    'div',
    { className: 'mode' },
    el('b', {
      className: env,
      textContent: env === 'live' ? 'Real money' : 'Exchange demo',
    }),
    rest.filter(Boolean).join(' · '),
  );
function confirm(p: Question) {
  const lines = el('dl');
  for (const [k, v] of p.show.lines)
    lines.append(el('dt', { textContent: k }), el('dd', { className: 'num', textContent: v }));
  const answer = (yes: boolean) => {
    for (const b of document.querySelectorAll('button')) b.disabled = true;
    void invoke('trusted_answer', { id: p.id, yes }).catch(close);
  };
  const no = button('Cancel', 'confirm-no', '', () => answer(false));
  const yes = button('Confirm', 'confirm-yes', 'primary', () => answer(true));
  // Not by accident: a click or key that was meant for the window before does nothing.
  yes.disabled = true;
  setTimeout(() => (yes.disabled = false), 700);
  show(
    mode(p.account.env, p.exchange, p.account.name === p.exchange ? '' : p.account.name),
    id(el('h1', { textContent: p.show.title }), 'confirm-title'),
    p.show.lines.length > 0 && lines,
    ...p.show.warnings.map((w) => el('p', { className: 'warn', textContent: w })),
    el('footer', {}, no, yes),
  );
  no.focus();
}

async function load() {
  const p = await invoke<Question | null>('trusted_state');
  if (p) confirm(p);
  else close();
}

document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: light)').matches
  ? 'light'
  : 'dark';
window.addEventListener('keydown', (e) => e.key === 'Escape' && close());
load().catch((e: unknown) => show(el('p', { className: 'error-text', textContent: why(e) })));
