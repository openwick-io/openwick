import { useEffect, useRef, useState } from 'react';
import { toolGroups, type DrawingTool, type DrawingType, type ToolGroup } from '@openwick/chart';
import type { DrawingPrefsApi } from '../state/drawingPrefs';
import { Icon, type IconName } from './icons';
import { ToolIcon } from './ToolIcon';
import { IconButton } from './ui';

export const GROUP_ICON: Record<ToolGroup, IconName> = {
  lines: 'trend',
  channels: 'rect',
  pitchfork: 'ray',
  fib: 'fib',
  gann: 'rect',
  patterns: 'trend',
  elliott: 'trend',
  cycles: 'vline',
  projection: 'measure',
  brushes: 'pencil',
  arrows: 'ray',
  shapes: 'rect',
  text: 'text',
};

const BASIC: { tool: DrawingTool; icon: IconName; label: string }[] = [
  { tool: 'cursor', icon: 'cursor', label: 'Arrow' },
  { tool: 'crosshair', icon: 'crosshair', label: 'Crosshair' },
];

const SHORTCUT: Partial<Record<DrawingType, string>> = {
  trend: 'Alt+T',
  hline: 'Alt+H',
  vline: 'Alt+V',
  fib: 'Alt+F',
  rect: 'Alt+R',
};

const GROUPS = toolGroups();
const LABEL = new Map(GROUPS.flatMap((g) => g.tools.map((t) => [t.type, t.label] as const)));
const GROUP_OF = new Map(GROUPS.flatMap((g) => g.tools.map((t) => [t.type, g.label] as const)));

export function DrawingToolbar(p: {
  tool: DrawingTool;
  dp: DrawingPrefsApi;
  stay: boolean;
  locked: boolean;
  hidden: boolean;
  onTool(t: DrawingTool): void;
  onStay(): void;
  onLock(): void;
  onHide(): void;
  onDeleteAll(): void;
}) {
  const [open, setOpen] = useState<ToolGroup | null>(null);
  const [query, setQuery] = useState('');
  const { dp } = p;
  const favs = dp.prefs.favourites;
  const [last, setLast] = useState<Partial<Record<ToolGroup, DrawingType>>>({});
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    const away = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(null);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  const activeGroup = GROUPS.find((g) => g.tools.some((t) => t.type === p.tool))?.id ?? null;

  return (
    <nav className="drawbar" aria-label="Drawing tools" ref={root} data-testid="drawbar">
      {BASIC.map((t) => (
        <IconButton
          key={t.tool}
          icon={t.icon}
          label={t.label}
          desc={
            t.tool === 'cursor'
              ? 'Plain pointer. Select and move drawings, no crosshair.'
              : 'Follow the pointer with price and time readouts.'
          }
          active={p.tool === t.tool}
          onClick={() => p.onTool(t.tool)}
          size={20}
          tipSide="right"
        />
      ))}
      <span className="drawbar-sep" />
      <IconButton
        icon="search"
        label="Find a drawing tool"
        desc="Search every drawing tool by name."
        shortcut="Ctrl+Shift+D"
        onClick={() => dp.setSearchOpen(true)}
        size={20}
        tipSide="right"
      />
      {favs.length > 0 && (
        <div className="drawfavs" data-testid="draw-favourites" aria-label="Favourite tools">
          {favs.map((t) => (
            <button
              key={t}
              type="button"
              className={`icon-btn${p.tool === t ? ' active' : ''}`}
              aria-label={`Favourite: ${LABEL.get(t) ?? t}`}
              data-tip={LABEL.get(t) ?? t}
              data-tip-desc="Favourite tool. Click to draw."
              data-tip-side="right"
              data-testid={`draw-fav-${t}`}
              onClick={() => p.onTool(p.tool === t ? 'crosshair' : t)}
            >
              <ToolIcon type={t} size={20} />
            </button>
          ))}
          <span className="drawbar-sep" />
        </div>
      )}
      {GROUPS.map((g) => {
        const shown = last[g.id] ?? g.tools[0]?.type;
        const label = g.tools.find((t) => t.type === shown)?.label ?? g.label;
        return (
          <div className="drawgroup" key={g.id}>
            <button
              type="button"
              className={`icon-btn${activeGroup === g.id ? ' active' : ''}`}
              aria-label={`${g.label}: ${label}`}
              aria-haspopup="menu"
              aria-expanded={open === g.id}
              data-tip={`${g.label}: ${label}`}
              data-tip-desc="Click to draw, or open the menu for more tools."
              data-tip-side="right"
              data-testid={`draw-group-${g.id}`}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setPos({
                  left: r.right + 6,
                  top: Math.max(8, Math.min(r.top, window.innerHeight - 440)),
                });
                if (open !== g.id && activeGroup === g.id) p.onTool('crosshair');
                else if (open === g.id && shown) {
                  p.onTool(p.tool === shown ? 'crosshair' : shown);
                  setOpen(null);
                  return;
                }
                setOpen(open === g.id ? null : g.id);
              }}
            >
              {shown ? (
                <ToolIcon type={shown} size={20} />
              ) : (
                <Icon name={GROUP_ICON[g.id]} size={20} />
              )}
              <span className="drawgroup-caret" aria-hidden />
            </button>
            {open === g.id && (
              <div
                className="drawmenu"
                style={pos}
                role="menu"
                aria-label={g.label}
                data-testid={`draw-menu-${g.id}`}
              >
                <input
                  className="drawmenu-search"
                  type="search"
                  placeholder="Search all tools..."
                  aria-label="Search drawing tools"
                  data-testid="draw-menu-search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <div className="drawmenu-title">{query.trim() ? 'Results' : g.label}</div>
                {(query.trim()
                  ? GROUPS.flatMap((x) => x.tools).filter((t) =>
                      `${t.label} ${t.type} ${GROUP_OF.get(t.type) ?? ''}`
                        .toLowerCase()
                        .includes(query.trim().toLowerCase()),
                    )
                  : g.tools
                ).map((t) => (
                  <div key={t.type} className="drawmenu-row">
                    <button
                      type="button"
                      role="menuitem"
                      className={`drawmenu-item${p.tool === t.type ? ' active' : ''}`}
                      data-testid={`draw-tool-${t.type}`}
                      onClick={() => {
                        setLast((l) => ({ ...l, [g.id]: t.type }));
                        p.onTool(t.type);
                        setOpen(null);
                      }}
                    >
                      <ToolIcon type={t.type} size={18} />
                      <span>{t.label}</span>
                      {SHORTCUT[t.type] && <kbd>{SHORTCUT[t.type]}</kbd>}
                    </button>
                    <button
                      type="button"
                      className={`drawmenu-star${favs.includes(t.type) ? ' on' : ''}`}
                      aria-label={`${favs.includes(t.type) ? 'Unstar' : 'Star'} ${t.label}`}
                      aria-pressed={favs.includes(t.type)}
                      data-testid={`draw-star-${t.type}`}
                      onClick={() => dp.toggleFavourite(t.type)}
                    >
                      <Icon name="star" size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <span className="drawbar-sep" />
      <button
        type="button"
        className={`icon-btn${dp.magnetMode !== 'off' ? ' active' : ''}`}
        aria-label={`Magnet: ${dp.magnetMode} (click to change)`}
        data-tip={`Magnet: ${dp.magnetMode}`}
        data-tip-desc="Snap points to OHLC. Click to cycle off, weak, strong."
        data-tip-side="right"
        data-testid="draw-magnet"
        data-mode={dp.magnetMode}
        onClick={dp.cycleMagnet}
      >
        <Icon name="magnet" size={20} />
        {dp.magnetMode !== 'off' && (
          <span className="drawmag-badge" aria-hidden>
            {dp.magnetMode === 'weak' ? 'W' : 'S'}
          </span>
        )}
      </button>
      <IconButton
        icon="pencil"
        label={p.stay ? 'Stay in drawing mode: on' : 'Stay in drawing mode: off'}
        desc="Keep the tool active after each drawing. Esc leaves it."
        active={p.stay}
        onClick={p.onStay}
        size={20}
        tipSide="right"
      />
      <IconButton
        icon={p.locked ? 'lock' : 'unlock'}
        label={p.locked ? 'Unlock drawings' : 'Lock all drawings'}
        desc="Locked drawings can be selected but not moved."
        active={p.locked}
        onClick={p.onLock}
        size={20}
        tipSide="right"
      />
      <IconButton
        icon={p.hidden ? 'eyeOff' : 'eye'}
        label={p.hidden ? 'Show drawings' : 'Hide all drawings'}
        desc="Hide every drawing without deleting it."
        active={p.hidden}
        onClick={p.onHide}
        size={20}
        tipSide="right"
      />
      <IconButton
        icon="trash"
        label="Remove all drawings"
        desc="Delete every drawing on this symbol."
        onClick={p.onDeleteAll}
        size={20}
        tipSide="right"
      />
    </nav>
  );
}
