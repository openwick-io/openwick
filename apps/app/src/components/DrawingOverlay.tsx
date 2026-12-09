import { useEffect, useMemo, useRef, useState } from 'react';
import { toolGroups, type Chart, type Drawing, type DrawingTool } from '@openwick/chart';
import type { DrawingPrefsApi } from '../state/drawingPrefs';
import { Icon } from './icons';
import { ToolIcon } from './ToolIcon';

const ALL = toolGroups().flatMap((g) => g.tools.map((t) => ({ ...t, group: g.label })));

/** Quick-search palette for all drawing tools (Ctrl+Shift+D). */
function DrawingSearch(p: { dp: DrawingPrefsApi; onTool(t: DrawingTool): void }) {
  const { dp } = p;
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const hits = s
      ? ALL.filter((t) => `${t.label} ${t.type} ${t.group}`.toLowerCase().includes(s))
      : [...ALL].sort(
          (a, b) =>
            Number(dp.prefs.favourites.includes(b.type)) -
            Number(dp.prefs.favourites.includes(a.type)),
        );
    return hits.slice(0, 60);
  }, [q, dp.prefs.favourites]);
  const pick = (i: number) => {
    const t = list[i];
    if (!t) return;
    p.onTool(t.type);
    dp.setSearchOpen(false);
  };
  return (
    <div
      className="drawsearch-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && dp.setSearchOpen(false)}
    >
      <div
        className="drawsearch"
        role="dialog"
        aria-label="Find drawing tool"
        data-testid="draw-search"
      >
        <input
          ref={input}
          type="search"
          placeholder="Find a drawing tool..."
          aria-label="Find a drawing tool"
          data-testid="draw-search-input"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setSel(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              dp.setSearchOpen(false);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSel((i) => Math.min(list.length - 1, i + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSel((i) => Math.max(0, i - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              pick(sel);
            }
          }}
        />
        <div className="drawsearch-list" role="listbox">
          {list.length === 0 && <div className="drawsearch-none">No tool matches.</div>}
          {list.map((t, i) => (
            <div key={t.type} className={`drawmenu-row${i === sel ? ' sel' : ''}`}>
              <button
                type="button"
                role="option"
                aria-selected={i === sel}
                className="drawmenu-item"
                data-testid={`draw-search-item-${t.type}`}
                onClick={() => pick(i)}
              >
                <ToolIcon type={t.type} size={18} />
                <span>{t.label}</span>
                <kbd>{t.group}</kbd>
              </button>
              <button
                type="button"
                className={`drawmenu-star${dp.prefs.favourites.includes(t.type) ? ' on' : ''}`}
                aria-label={`${dp.prefs.favourites.includes(t.type) ? 'Unstar' : 'Star'} ${t.label}`}
                data-testid={`draw-search-star-${t.type}`}
                onClick={() => dp.toggleFavourite(t.type)}
              >
                <Icon name="star" size={14} />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Right-click menu of a drawing. */
function DrawingMenu(p: {
  chart: Chart;
  drawing: Drawing;
  at: { x: number; y: number };
  dp: DrawingPrefsApi;
  onEditText(): void;
  onClose(): void;
}) {
  const { chart, drawing: d } = p;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) p.onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && p.onClose();
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [p]);
  const item = (id: string, label: string, run: () => void, kbd?: string, disabled?: boolean) => (
    <button
      type="button"
      role="menuitem"
      className="drawmenu-item"
      disabled={disabled}
      data-testid={`drawing-menu-${id}`}
      onClick={() => {
        run();
        p.onClose();
      }}
    >
      <span>{label}</span>
      {kbd && <kbd>{kbd}</kbd>}
    </button>
  );
  return (
    <div
      ref={ref}
      className="drawmenu drawctx"
      role="menu"
      aria-label="Drawing actions"
      data-testid="drawing-menu"
      style={{
        left: Math.min(p.at.x, window.innerWidth - 230),
        top: Math.min(p.at.y, window.innerHeight - 330),
      }}
    >
      {item('duplicate', 'Duplicate', () => chart.duplicateDrawing(d.id), 'Ctrl+D')}
      {item('copy', 'Copy', () => chart.copyDrawing(d.id), 'Ctrl+C')}
      {item('paste', 'Paste', () => chart.pasteDrawing(), 'Ctrl+V', !chart.hasCopiedDrawing())}
      {item('front', 'Bring to front', () => chart.bringToFront(d.id))}
      {item('back', 'Send to back', () => chart.sendToBack(d.id))}
      {item('lock', d.locked ? 'Unlock' : 'Lock', () =>
        chart.updateDrawing(d.id, { locked: !d.locked }),
      )}
      {item('hide', 'Hide', () => chart.updateDrawing(d.id, { hidden: true }))}
      {item('default', 'Use style as tool default', () => p.dp.setDefault(d))}
      {item('edit-text', 'Edit text', p.onEditText, undefined, d.type === 'sticker')}
      {item('delete', 'Delete', () => chart.removeDrawing(d.id), 'Del')}
    </div>
  );
}

/** Drawing extras that live over the chart: keyboard shortcuts, quick search, right-click menu. */
export function DrawingOverlay(p: {
  chart: Chart | null;
  dp: DrawingPrefsApi;
  drawings: Drawing[];
  onTool(t: DrawingTool): void;
  onEditText(id: string): void;
}) {
  const { chart, dp } = p;
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  useEffect(() => chart?.on('drawingMenu', setMenu), [chart]);

  useEffect(() => {
    if (!chart) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable)
      )
        return;
      if (document.querySelector('.modal')) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'd' && e.shiftKey) {
        e.preventDefault();
        dp.setSearchOpen(true);
      } else if (k === 'd' && chart.getSelected()) {
        e.preventDefault();
        chart.duplicateDrawing();
      } else if (k === 'c' && chart.getSelected() && !window.getSelection()?.toString()) {
        e.preventDefault();
        chart.copyDrawing();
      } else if (k === 'v' && chart.hasCopiedDrawing()) {
        e.preventDefault();
        chart.pasteDrawing();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [chart, dp]);

  const menuDrawing = menu ? p.drawings.find((d) => d.id === menu.id) : undefined;
  return (
    <>
      {dp.searchOpen && <DrawingSearch dp={dp} onTool={p.onTool} />}
      {chart && menu && menuDrawing && (
        <DrawingMenu
          chart={chart}
          drawing={menuDrawing}
          at={menu}
          dp={dp}
          onEditText={() => p.onEditText(menuDrawing.id)}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}
