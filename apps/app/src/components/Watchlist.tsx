import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { formatValue, pricePrecision } from '@openwick/chart';
import { createStreamingProvider, sourceLabel, symbolParts, type Ticker } from '../data';
import {
  addFolder,
  group,
  MAX_FOLDER_NAME,
  moveFolder,
  newFolderId,
  placeSymbol,
  removeFolder,
  removeSymbol,
  renameFolder,
  type Beside,
  type Watch,
  type WatchEntry,
} from '../state/watchFolders';
import { useNicknameOf } from '../state/nicknames';
import { SymbolSearch } from './DataSourceSearch';
import { Icon, type IconName } from './icons';
import { Row, Sheet } from './phone/Sheet';
import { Panel } from './Sidebar';
import { IconButton, useDismiss } from './ui';

const LONG_PRESS_MS = 500;
/** So far the mouse moves before a click becomes a drag. */
const DRAG_FROM = 5;

type Item = { kind: 'symbol' | 'folder'; id: string };
/** A name is being typed: of a new folder (`symbol` goes into it), or of `folder`. */
type Naming = { folder?: string; symbol?: string };
interface Drop {
  folder: string | null;
  to?: Beside;
  /** The row that shows where it goes. */
  row: string;
  side: 'before' | 'after' | 'into';
}
interface Drag extends Item {
  label: string;
  x: number;
  y: number;
  drop: Drop | null;
}

export function Watchlist(p: {
  symbols: string[];
  folders: WatchEntry[];
  /** Folders that are closed. */
  closed: string[];
  current: string;
  demo: boolean;
  onSelect(s: string): void;
  onChange(change: (w: Watch) => Watch): void;
  onClosed(ids: string[]): void;
}) {
  const { ticks, flash } = useTickers(p.symbols, p.demo);
  const { folders, loose } = useMemo(() => group(p.symbols, p.folders), [p.symbols, p.folders]);
  const nicknameOf = useNicknameOf();
  const [naming, setNaming] = useState<Naming | null>(null);
  const [menu, setMenu] = useState<(Item & { x: number; y: number }) | null>(null);
  const body = useRef<HTMLTableSectionElement>(null);

  const setOpen = (id: string, open: boolean) =>
    p.onClosed(open ? p.closed.filter((x) => x !== id) : [...p.closed, id]);
  const toggle = (id: string) => setOpen(id, p.closed.includes(id));
  const blockOf = (id: string) => folders.find((f) => f.id === id);
  const labelOf = (x: Item) =>
    x.kind === 'folder'
      ? (blockOf(x.id)?.name ?? '')
      : (nicknameOf(x.id)?.ticker ?? symbolParts(x.id).base);

  /** Where it lands when it is dropped here. */
  const dropAt = (item: Item, x: number, y: number): Drop | null => {
    const el = document.elementFromPoint(x, y);
    const row = el?.closest<HTMLElement>('[data-wl]');
    if (!row || !body.current?.contains(row)) {
      const panel = body.current?.closest('.panel-body');
      if (!panel?.contains(el ?? null) || el?.closest('thead')) return null;
      const last = body.current?.querySelector<HTMLElement>('[data-wl]:last-child')?.dataset.wl;
      if (item.kind === 'symbol') return { folder: null, row: last ?? '', side: 'after' };
      const f = folders.at(-1);
      return f ? { folder: null, row: lastRow(f, p.closed), side: 'after' } : null;
    }
    const { wl: key = '', wlIn: inside = '' } = row.dataset;
    const box = row.getBoundingClientRect();
    const after = y > box.top + box.height / 2;
    const side = after ? 'after' : 'before';
    const id = key.slice(2);
    const onFolder = key.startsWith('f:');
    if (item.kind === 'symbol') {
      if (onFolder) return { folder: id, row: key, side: 'into' };
      if (key.startsWith('s:'))
        return id === item.id
          ? null
          : { folder: inside || null, to: { id, after }, row: key, side };
      return { folder: inside || null, row: key, side: 'into' };
    }
    const f = blockOf(onFolder ? id : inside) ?? folders.at(-1);
    if (!f || f.id === item.id) return null;
    if (onFolder && !after)
      return { folder: null, to: { id, after: false }, row: key, side: 'before' };
    return {
      folder: null,
      to: { id: f.id, after: true },
      row: lastRow(f, p.closed),
      side: 'after',
    };
  };
  const { drag, press } = useRowGestures({
    dropAt,
    labelOf,
    onDrop: (item, d) =>
      p.onChange((w) =>
        item.kind === 'symbol'
          ? placeSymbol(w, item.id, d.folder, d.to)
          : moveFolder(w, item.id, d.to),
      ),
    onMenu: (item, x, y) => setMenu({ ...item, x, y }),
  });
  const mark = (key: string) => (drag?.drop?.row === key ? ` drop-${drag.drop.side}` : '');
  const gestures = (item: Item) => ({
    onPointerDown: (e: ReactPointerEvent) => press(e, item),
    onContextMenu: (e: ReactMouseEvent) => {
      if ((e.target as Element).closest('input')) return;
      e.preventDefault();
      setMenu({ ...item, x: e.clientX, y: e.clientY });
    },
  });

  const nameInput = (value: string) => (
    <NameInput
      value={value}
      onDone={(name) => {
        const { folder, symbol } = naming ?? {};
        setNaming(null);
        if (name === null) return;
        if (folder) return p.onChange((w) => renameFolder(w, folder, name));
        const id = newFolderId();
        p.onChange((w) => {
          const next = addFolder(w, id, name);
          return symbol && next !== w ? placeSymbol(next, symbol, id) : next;
        });
      }}
    />
  );
  const symbolRow = (s: string, folder: string) => {
    const t = ticks[s];
    const dir = t ? (t.changePct >= 0 ? 'up' : 'down') : '';
    const nick = nicknameOf(s);
    const { base, quote } = nick ? { base: nick.ticker, quote: '' } : symbolParts(s);
    return (
      <tr
        key={s}
        className={`${s === p.current ? 'current' : ''} ${flash[s] ? `flash-${flash[s]}` : ''}${folder ? ' in-folder' : ''}${drag?.id === s ? ' dragged' : ''}${mark(`s:${s}`)}`}
        onClick={() => p.onSelect(s)}
        data-testid={`watch-row-${s}`}
        data-wl={`s:${s}`}
        data-wl-in={folder}
        {...gestures({ kind: 'symbol', id: s })}
      >
        <td>
          <span className="coin-dot" style={{ background: `hsl(${hue(s)} 65% 55%)` }} />
          {base}
          {quote && <small>/{quote}</small>}
          <span className="wl-ex" data-testid="source-tag">
            {sourceLabel(s)}
          </span>
        </td>
        <td className="num">{t ? formatValue(t.last, pricePrecision(t.last)) : '—'}</td>
        <td className={`num ${dir}`}>
          {t ? `${t.changePct >= 0 ? '+' : ''}${t.changePct.toFixed(2)}%` : '—'}
        </td>
        <td className="rm">
          <button
            type="button"
            className="row-remove"
            aria-label={`Remove ${s}`}
            onClick={(e) => {
              e.stopPropagation();
              p.onChange((w) => removeSymbol(w, s));
            }}
          >
            <Icon name="close" size={13} />
          </button>
        </td>
      </tr>
    );
  };

  return (
    <Panel
      title="Watchlist"
      actions={
        <>
          <IconButton
            icon="folderPlus"
            label="New folder"
            size={16}
            tipSide="left"
            testId="watch-new-folder"
            onClick={() => setNaming({})}
          />
          <SymbolSearch
            add
            symbol={p.current}
            onSelect={p.onSelect}
            watchlist={p.symbols}
            onToggleWatch={(id) =>
              p.onChange((w) =>
                w.watchlist.includes(id) ? removeSymbol(w, id) : placeSymbol(w, id, null),
              )
            }
          />
        </>
      }
    >
      <table className={`wl${drag ? ' dragging' : ''}`}>
        <thead>
          <tr>
            <th>Symbol</th>
            <th>Last</th>
            <th>Chg%</th>
            <th aria-hidden="true" />
          </tr>
        </thead>
        <tbody ref={body}>
          {folders.flatMap((f) => {
            const open = !p.closed.includes(f.id);
            const item: Item = { kind: 'folder', id: f.id };
            const head = (
              <tr
                key={f.id}
                className={`wl-folder${menu?.id === f.id ? ' active' : ''}${drag?.id === f.id ? ' dragged' : ''}${mark(`f:${f.id}`)}`}
                data-testid={`watch-folder-${f.name}`}
                data-wl={`f:${f.id}`}
                {...(naming?.folder === f.id
                  ? {}
                  : { onClick: () => toggle(f.id), ...gestures(item) })}
              >
                <td colSpan={4}>
                  <div className="wl-folder-row">
                    {naming?.folder === f.id ? (
                      <>
                        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
                        {nameInput(f.name)}
                      </>
                    ) : (
                      <>
                        {/* the click bubbles to the row */}
                        <button type="button" className="wl-folder-name" aria-expanded={open}>
                          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
                          <span>{f.name}</span>
                          <small>{f.symbols.length}</small>
                        </button>
                        {/* a portal still bubbles to its parent in React */}
                        <span className="wl-folder-tools" onClick={(e) => e.stopPropagation()}>
                          <SymbolSearch
                            add
                            into={f.name}
                            symbol={p.current}
                            onSelect={p.onSelect}
                            watchlist={f.symbols}
                            onToggleWatch={(id) => {
                              if (!f.symbols.includes(id)) setOpen(f.id, true);
                              p.onChange((w) =>
                                f.symbols.includes(id)
                                  ? removeSymbol(w, id)
                                  : placeSymbol(w, id, f.id),
                              );
                            }}
                          />
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label={`Options for ${f.name}`}
                            aria-haspopup="menu"
                            onClick={(e) => {
                              const b = e.currentTarget.getBoundingClientRect();
                              setMenu({ ...item, x: b.left, y: b.bottom + 4 });
                            }}
                          >
                            <Icon name="more" size={15} />
                          </button>
                        </span>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            );
            if (!open) return [head];
            if (f.symbols.length) return [head, ...f.symbols.map((s) => symbolRow(s, f.id))];
            return [
              head,
              <tr
                key={`${f.id}-empty`}
                className={`wl-hint${mark(`e:${f.id}`)}`}
                data-wl={`e:${f.id}`}
                data-wl-in={f.id}
              >
                <td colSpan={4}>Empty</td>
              </tr>,
            ];
          })}
          {naming && !naming.folder && (
            <tr className="wl-folder">
              <td colSpan={4}>
                <div className="wl-folder-row">
                  <Icon name="chevronDown" size={14} />
                  {nameInput('')}
                </div>
              </td>
            </tr>
          )}
          {folders.length > 0 && loose.length > 0 && (
            <tr className="wl-gap" aria-hidden="true">
              <td colSpan={4} />
            </tr>
          )}
          {loose.map((s) => symbolRow(s, ''))}
          {drag?.kind === 'symbol' && folders.length > 0 && !loose.length && (
            <tr className={`wl-hint${mark('e:')}`} data-wl="e:" data-wl-in="">
              <td colSpan={4}>No folder</td>
            </tr>
          )}
        </tbody>
      </table>
      {!p.symbols.length && !folders.length && !naming && (
        <p className="empty">Your watchlist is empty.</p>
      )}
      {drag &&
        createPortal(
          <div className="wl-ghost" style={{ left: drag.x + 12, top: drag.y + 8 }}>
            {drag.label}
          </div>,
          document.body,
        )}
      {menu && (
        <RowMenu title={labelOf(menu)} x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          {(entry) =>
            menu.kind === 'folder' ? (
              <>
                {entry('Rename', 'pencil', () => setNaming({ folder: menu.id }))}
                {entry(
                  'Delete folder',
                  'trash',
                  () => p.onChange((w) => removeFolder(w, menu.id)),
                  { danger: true },
                )}
              </>
            ) : (
              <>
                <div className="menu-title">Move to</div>
                <div className="wl-menu-list">
                  {folders.map((f) =>
                    entry(
                      f.name,
                      'folder',
                      () => p.onChange((w) => placeSymbol(w, menu.id, f.id)),
                      { key: f.id, active: f.symbols.includes(menu.id) },
                    ),
                  )}
                </div>
                {folders.length > 0 &&
                  !loose.includes(menu.id) &&
                  entry('No folder', 'folderOff', () =>
                    p.onChange((w) => placeSymbol(w, menu.id, null)),
                  )}
                {entry('New folder', 'folderPlus', () => setNaming({ symbol: menu.id }))}
                <div className="wl-menu-sep" />
                {entry('Remove', 'trash', () => p.onChange((w) => removeSymbol(w, menu.id)), {
                  danger: true,
                })}
              </>
            )
          }
        </RowMenu>
      )}
    </Panel>
  );
}

function lastRow(f: { id: string; symbols: string[] }, closed: string[]): string {
  if (closed.includes(f.id)) return `f:${f.id}`;
  const s = f.symbols.at(-1);
  return s ? `s:${s}` : `e:${f.id}`;
}

function useTickers(symbols: string[], demo: boolean) {
  const [ticks, setTicks] = useState<Record<string, Ticker>>({});
  const [flash, setFlash] = useState<Record<string, 'up' | 'down'>>({});
  const prev = useRef<Record<string, number>>({});
  // Sorted: moving a row must not connect to the exchanges again.
  const key = [...symbols].sort().join(',');

  useEffect(() => {
    if (!key) return;
    const stream = createStreamingProvider(demo);
    let pending: Record<string, Ticker> = {};
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      const batch = pending;
      pending = {};
      const fl: Record<string, 'up' | 'down'> = {};
      for (const t of Object.values(batch)) {
        const before = prev.current[t.symbol];
        if (before !== undefined && t.last !== before)
          fl[t.symbol] = t.last > before ? 'up' : 'down';
        prev.current[t.symbol] = t.last;
      }
      setTicks((s) => ({ ...s, ...batch }));
      if (Object.keys(fl).length) setFlash((f) => ({ ...f, ...fl }));
    };
    const stop = stream.subscribeTickers(key.split(','), (t) => {
      pending[t.symbol] = t;
      timer ??= setTimeout(flush, 300);
    });
    return () => {
      stop();
      if (timer) clearTimeout(timer);
    };
  }, [key, demo]);

  useEffect(() => {
    if (!Object.keys(flash).length) return;
    const t = setTimeout(() => setFlash({}), 600);
    return () => clearTimeout(t);
  }, [flash]);
  return { ticks, flash };
}

/** Dragging with the mouse, and a long press with a finger, which opens the menu. */
function useRowGestures(o: {
  dropAt(item: Item, x: number, y: number): Drop | null;
  labelOf(item: Item): string;
  onDrop(item: Item, d: Drop): void;
  onMenu(item: Item, x: number, y: number): void;
}) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const now = useRef(o);
  now.current = o;
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const press = (e: ReactPointerEvent, item: Item) => {
    stop.current?.();
    const mouse = e.pointerType === 'mouse';
    if (e.button !== 0 || (e.target as Element).closest('input, .row-remove, .wl-folder-tools'))
      return;
    const from = { x: e.clientX, y: e.clientY };
    let at: Drag | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('blur', end);
      window.removeEventListener('keydown', key, true);
      stop.current = null;
      setDrag(null);
    };
    const move = (m: PointerEvent) => {
      const [x, y] = [m.clientX, m.clientY];
      const far = Math.hypot(x - from.x, y - from.y);
      if (!mouse) {
        if (far > 8) end();
        return;
      }
      if (!at && far < DRAG_FROM) return;
      const list = document.querySelector('.wl')?.closest('.panel-body');
      const box = list?.getBoundingClientRect();
      if (list && box && y < box.top + 50) list.scrollTop -= 8;
      if (list && box && y > box.bottom - 24) list.scrollTop += 8;
      const drop = now.current.dropAt(item, x, y);
      at = { ...item, label: now.current.labelOf(item), x, y, drop };
      setDrag(at);
    };
    const up = () => {
      const d = at?.drop;
      end();
      if (at) swallowClick();
      if (d) now.current.onDrop(item, d);
    };
    const key = (k: KeyboardEvent) => {
      if (k.key !== 'Escape' || !at) return;
      k.stopPropagation();
      end();
    };
    stop.current = end;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', end);
    window.addEventListener('blur', end);
    window.addEventListener('keydown', key, true);
    if (!mouse)
      timer = setTimeout(() => {
        end();
        swallowNextClick();
        now.current.onMenu(item, from.x, from.y);
      }, LONG_PRESS_MS);
  };
  return { drag, press };
}
/** The finger is still down. Android may take the touch away (pointercancel), then no click comes. */
function swallowNextClick() {
  const off = (e: Event) => {
    window.removeEventListener('pointerup', off, true);
    window.removeEventListener('pointercancel', off, true);
    if (e.type === 'pointerup') swallowClick();
  };
  window.addEventListener('pointerup', off, true);
  window.addEventListener('pointercancel', off, true);
}
/** The click that follows when a drag or a long press ends. It would open a chart, or close the menu that just appeared. */
function swallowClick() {
  const stop = (e: Event) => {
    e.stopPropagation();
    e.preventDefault();
  };
  const off = () => {
    window.removeEventListener('click', stop, true);
    window.removeEventListener('pointerdown', off, true);
  };
  window.addEventListener('click', stop, true);
  window.addEventListener('pointerdown', off, true);
  setTimeout(off, 350);
}

function NameInput({ value, onDone }: { value: string; onDone(name: string | null): void }) {
  const [text, setText] = useState(value);
  const done = useRef(false);
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(name?.trim() ? name : null);
  };
  return (
    <input
      autoFocus
      className="wl-name"
      aria-label="Folder name"
      placeholder="Folder name"
      value={text}
      maxLength={MAX_FOLDER_NAME}
      spellCheck={false}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(text);
        else if (e.key === 'Escape') finish(null);
        else return;
        e.stopPropagation();
      }}
      onBlur={() => finish(text)}
    />
  );
}

type MenuEntry = (
  label: string,
  icon: IconName,
  onClick: () => void,
  o?: { key?: string; active?: boolean; danger?: boolean },
) => ReactNode;

/** Next to the pointer; on a phone a sheet. */
function RowMenu(p: {
  title: string;
  x: number;
  y: number;
  onClose(): void;
  children(entry: MenuEntry): ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: p.x, top: p.y });
  const phone = document.documentElement.dataset.form === 'phone';
  useDismiss(ref, p.onClose, !phone);
  useEffect(() => {
    const b = ref.current?.getBoundingClientRect();
    if (!b) return;
    setAt({
      left: Math.max(8, Math.min(p.x, window.innerWidth - b.width - 8)),
      top: Math.max(8, Math.min(p.y, window.innerHeight - b.height - 8)),
    });
  }, [p.x, p.y]);
  const entry: MenuEntry = (label, icon, onClick, o = {}) => {
    const run = () => {
      p.onClose();
      onClick();
    };
    return phone ? (
      <Row
        key={o.key}
        icon={<Icon name={icon} size={20} />}
        active={o.active}
        danger={o.danger}
        onClick={run}
      >
        {label}
      </Row>
    ) : (
      <button
        key={o.key}
        type="button"
        role="menuitem"
        className={`menu-item${o.active ? ' active' : ''}${o.danger ? ' danger' : ''}`}
        onClick={run}
      >
        <Icon name={icon} size={16} />
        <span>{label}</span>
        {o.active && <Icon name="check" size={16} className="menu-check" />}
      </button>
    );
  };
  // It is not part of the table: clicks in it must not reach the rows.
  return createPortal(
    <div onClick={(e) => e.stopPropagation()}>
      {phone ? (
        <Sheet title={p.title} onClose={p.onClose} testId="watch-menu">
          {p.children(entry)}
        </Sheet>
      ) : (
        <div
          ref={ref}
          className="popover menu wl-menu"
          role="menu"
          aria-label={p.title}
          data-testid="watch-menu"
          style={at}
        >
          {p.children(entry)}
        </div>
      )}
    </div>,
    document.body,
  );
}

function hue(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}
