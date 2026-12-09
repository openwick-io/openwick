import { useEffect } from 'react';

/**
 * One tooltip for the whole app. Any element can opt in with data attributes:
 *
 *   data-tip="Trend line"            title (required)
 *   data-tip-desc="Click two points" one-line explanation (optional)
 *   data-tip-key="Alt+T"             shortcut, rendered as key caps (optional)
 *   data-tip-side="right"            bottom (default) | top | left | right
 *
 * Events are delegated from `document`, so there is no per-element cost, and the tooltip is a
 * single `position: fixed` node that is never clipped by `overflow` and flips to stay on screen.
 * It is driven imperatively (no React state) so hovering never re-renders anything.
 */

type Side = 'top' | 'bottom' | 'left' | 'right';

const SHOW_DELAY = 380;
/** Moving between neighbouring buttons within this window shows the next tip immediately. */
const WARM_MS = 450;
const GAP = 6;
const MARGIN = 8;

function keyCaps(combo: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  combo.split('+').forEach((k, i) => {
    if (i > 0) frag.append(document.createTextNode(' '));
    const el = document.createElement('kbd');
    el.textContent = k.trim();
    frag.append(el);
  });
  return frag;
}

function build(): {
  root: HTMLDivElement;
  title: HTMLSpanElement;
  keys: HTMLSpanElement;
  desc: HTMLDivElement;
} {
  const root = document.createElement('div');
  root.className = 'tip';
  root.setAttribute('role', 'tooltip');
  root.id = 'app-tooltip';
  const head = document.createElement('div');
  head.className = 'tip-head';
  const title = document.createElement('span');
  title.className = 'tip-title';
  const keys = document.createElement('span');
  keys.className = 'tip-keys';
  head.append(title, keys);
  const desc = document.createElement('div');
  desc.className = 'tip-desc';
  root.append(head, desc);
  return { root, title, keys, desc };
}

const SHORTCUT = /^(.*\S)\s*\(((?:Ctrl|Cmd|Alt|Shift|Esc)\b[^()]*|[^\sA-Za-z0-9()])\)$/;

/** "Undo (Ctrl+Z)" -> title "Undo" + keys "Ctrl+Z", so older labels get key caps without edits. */
function split(text: string, key: string | null): { title: string; key: string | null } {
  if (key) return { title: text, key };
  const m = SHORTCUT.exec(text);
  return m ? { title: m[1] as string, key: m[2] as string } : { title: text, key: null };
}

function sideOf(el: Element): Side {
  const s = el.getAttribute('data-tip-side');
  return s === 'top' || s === 'left' || s === 'right' ? s : 'bottom';
}

export function TooltipLayer() {
  useEffect(() => {
    const { root, title, keys, desc } = build();
    document.body.append(root);

    let target: Element | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastHidden = 0;
    let shown = false;

    const hide = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (shown) lastHidden = performance.now();
      shown = false;
      root.classList.remove('show');
      if (target) target.removeAttribute('aria-describedby');
      target = null;
    };

    const place = (el: Element) => {
      const r = el.getBoundingClientRect();
      const tw = root.offsetWidth;
      const th = root.offsetHeight;
      const vw = document.documentElement.clientWidth;
      const vh = document.documentElement.clientHeight;
      let side = sideOf(el);
      // flip when the preferred side has no room
      if (side === 'bottom' && r.bottom + GAP + th > vh - MARGIN && r.top - GAP - th > MARGIN)
        side = 'top';
      else if (side === 'top' && r.top - GAP - th < MARGIN) side = 'bottom';
      else if (side === 'right' && r.right + GAP + tw > vw - MARGIN) side = 'left';
      else if (side === 'left' && r.left - GAP - tw < MARGIN) side = 'right';

      let x: number;
      let y: number;
      if (side === 'top' || side === 'bottom') {
        x = r.left + r.width / 2 - tw / 2;
        y = side === 'bottom' ? r.bottom + GAP : r.top - GAP - th;
      } else {
        y = r.top + r.height / 2 - th / 2;
        x = side === 'right' ? r.right + GAP : r.left - GAP - tw;
      }
      x = Math.max(MARGIN, Math.min(x, vw - tw - MARGIN));
      y = Math.max(MARGIN, Math.min(y, vh - th - MARGIN));
      root.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    };

    const show = (el: Element) => {
      if (!el.isConnected) return;
      const text = el.getAttribute('data-tip');
      if (!text) return;
      const parts = split(text, el.getAttribute('data-tip-key'));
      title.textContent = parts.title;
      keys.replaceChildren(parts.key ? keyCaps(parts.key) : '');
      keys.hidden = !parts.key;
      const d = el.getAttribute('data-tip-desc');
      desc.textContent = d ?? '';
      desc.hidden = !d;
      // measure invisibly, then reveal
      root.classList.remove('show');
      place(el);
      el.setAttribute('aria-describedby', root.id);
      shown = true;
      root.classList.add('show');
    };

    const find = (n: EventTarget | null): Element | null =>
      n instanceof Element ? n.closest('[data-tip]') : null;

    const onOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const el = find(e.target);
      if (!el || el === target) return;
      hide();
      target = el;
      const warm = performance.now() - lastHidden < WARM_MS;
      if (warm) show(el);
      else timer = setTimeout(() => target === el && show(el), SHOW_DELAY);
    };
    const onOut = (e: PointerEvent) => {
      if (!target) return;
      const to = e.relatedTarget;
      if (to instanceof Node && target.contains(to)) return;
      hide();
    };
    const onFocus = (e: FocusEvent) => {
      const el = find(e.target);
      // only keyboard focus: mouse clicks already hid the tip on pointerdown
      if (el instanceof HTMLElement && el.matches(':focus-visible')) {
        hide();
        target = el;
        show(el);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide();
    };

    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointerout', onOut);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', hide);
    document.addEventListener('keydown', onKey);
    document.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
    window.addEventListener('resize', hide);
    return () => {
      hide();
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerout', onOut);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', hide);
      window.removeEventListener('resize', hide);
      root.remove();
    };
  }, []);
  return null;
}
