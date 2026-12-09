import { useRef, useState, type ReactNode } from 'react';
import { LAYOUT_IDS, LAYOUT_LABEL, layoutCellCount, type LayoutId } from '../state/layouts';
import type { LayoutPreset, LayoutSplits, LayoutSync } from '../state/workspace';
import { Icon } from './icons';
import { useDismiss } from './ui';

/** Tiny schematic of a layout for the picker. */
function LayoutGlyph({ id }: { id: LayoutId }) {
  const r = (x: number, y: number, w: number, h: number) => (
    <rect key={`${x}${y}`} x={x} y={y} width={w} height={h} rx="1" />
  );
  const cells: Record<LayoutId, ReactNode[]> = {
    '1': [r(1, 1, 22, 16)],
    '2v': [r(1, 1, 10.5, 16), r(12.5, 1, 10.5, 16)],
    '2h': [r(1, 1, 22, 7.5), r(1, 9.5, 22, 7.5)],
    '3': [r(1, 1, 10.5, 16), r(12.5, 1, 10.5, 7.5), r(12.5, 9.5, 10.5, 7.5)],
    '4': [r(1, 1, 10.5, 7.5), r(12.5, 1, 10.5, 7.5), r(1, 9.5, 10.5, 7.5), r(12.5, 9.5, 10.5, 7.5)],
  };
  return (
    <svg
      width="24"
      height="18"
      viewBox="0 0 24 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
    >
      {cells[id]}
    </svg>
  );
}

const SYNC_LABEL: Record<keyof LayoutSync, string> = {
  crosshair: 'Sync crosshair',
  time: 'Sync time range',
  symbol: 'Sync symbol',
  timeframe: 'Sync timeframe',
};

export function LayoutMenu(p: {
  layoutId: LayoutId;
  sync: LayoutSync;
  presets: LayoutPreset[];
  onLayout(id: LayoutId): void;
  onSync(patch: Partial<LayoutSync>): void;
  onSave(name: string): void;
  onLoad(id: string): void;
  onRename(id: string, name: string): void;
  onDelete(id: string): void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [rename, setRename] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, () => setOpen(false), open);
  const save = () => {
    if (!name.trim()) return;
    p.onSave(name);
    setName('');
  };
  return (
    <div className="popover-anchor" ref={ref}>
      <button
        type="button"
        className={`text-btn${p.layoutId !== '1' ? ' active' : ''}`}
        data-testid="layout-button"
        aria-haspopup="menu"
        aria-expanded={open}
        data-tip="Chart layout"
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="layout" />
        <span>Layout</span>
      </button>
      {open && (
        <div className="popover layout-pop" data-testid="layout-menu">
          <div className="layout-grid-picker">
            {LAYOUT_IDS.map((id) => (
              <button
                key={id}
                type="button"
                className={`layout-opt${p.layoutId === id ? ' on' : ''}`}
                data-testid={`layout-${id}`}
                aria-pressed={p.layoutId === id}
                aria-label={LAYOUT_LABEL[id]}
                data-tip={LAYOUT_LABEL[id]}
                onClick={() => p.onLayout(id)}
              >
                <LayoutGlyph id={id} />
              </button>
            ))}
          </div>
          <div className="layout-sec">Sync across charts</div>
          {(Object.keys(SYNC_LABEL) as (keyof LayoutSync)[]).map((k) => (
            <label key={k} className="layout-check">
              <input
                type="checkbox"
                data-testid={`layout-sync-${k}`}
                checked={p.sync[k]}
                disabled={p.layoutId === '1'}
                onChange={(e) => p.onSync({ [k]: e.target.checked })}
              />
              {SYNC_LABEL[k]}
            </label>
          ))}
          <div className="layout-sec">Saved layouts</div>
          <div className="layout-save-row">
            <input
              className="layout-name"
              data-testid="layout-name"
              placeholder="Name this layout"
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && save()}
            />
            <button
              type="button"
              className="btn primary"
              data-testid="layout-save"
              disabled={!name.trim()}
              onClick={save}
            >
              Save
            </button>
          </div>
          <ul className="layout-presets" data-testid="layout-presets">
            {p.presets.length === 0 && <li className="layout-empty">No saved layouts yet.</li>}
            {p.presets.map((pr) => (
              <li key={pr.id} className="layout-preset" data-testid={`layout-preset-${pr.id}`}>
                {renaming === pr.id ? (
                  <input
                    className="layout-name"
                    data-testid="layout-rename-input"
                    autoFocus
                    value={rename}
                    maxLength={60}
                    onChange={(e) => setRename(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        p.onRename(pr.id, rename);
                        setRenaming(null);
                      } else if (e.key === 'Escape') {
                        e.stopPropagation();
                        setRenaming(null);
                      }
                    }}
                    onBlur={() => setRenaming(null)}
                  />
                ) : (
                  <button
                    type="button"
                    className="layout-preset-name"
                    data-testid={`layout-load-${pr.id}`}
                    onClick={() => {
                      p.onLoad(pr.id);
                      setOpen(false);
                    }}
                  >
                    <LayoutGlyph id={pr.layoutId} />
                    <span>{pr.name}</span>
                    <small>{layoutCellCount(pr.layoutId)}</small>
                  </button>
                )}
                <button
                  type="button"
                  aria-label={`Rename ${pr.name}`}
                  data-testid={`layout-rename-${pr.id}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setRenaming(pr.id);
                    setRename(pr.name);
                  }}
                >
                  <Icon name="pencil" size={14} />
                </button>
                <button
                  type="button"
                  aria-label={`Delete ${pr.name}`}
                  data-testid={`layout-delete-${pr.id}`}
                  onClick={() => p.onDelete(pr.id)}
                >
                  <Icon name="trash" size={14} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** CSS-grid placement of each cell and the divider handles for a layout. */
export function LayoutGrid(p: {
  layoutId: LayoutId;
  splits: LayoutSplits;
  onSplits(s: Partial<LayoutSplits>): void;
  render(index: number): ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const n = layoutCellCount(p.layoutId);
  const { col, row } = p.splits;
  const two = p.layoutId === '2v' || p.layoutId === '2h';
  const hasCol = p.layoutId !== '1' && p.layoutId !== '2h';
  const hasRow = p.layoutId !== '1' && p.layoutId !== '2v';

  const style: React.CSSProperties =
    p.layoutId === '2h'
      ? { gridTemplateColumns: '1fr', gridTemplateRows: `${row}fr ${1 - row}fr` }
      : { gridTemplateColumns: `${col}fr ${1 - col}fr`, gridTemplateRows: `${row}fr ${1 - row}fr` };
  const place = (i: number): React.CSSProperties => {
    if (p.layoutId === '1') return { gridArea: '1 / 1 / 3 / 3' };
    if (p.layoutId === '2v') return { gridArea: `1 / ${i + 1} / 3 / ${i + 2}` };
    if (p.layoutId === '2h') return { gridArea: `${i + 1} / 1 / ${i + 2} / 2` };
    if (p.layoutId === '3')
      return i === 0 ? { gridArea: '1 / 1 / 3 / 2' } : { gridArea: `${i} / 2 / ${i + 1} / 3` };
    return {
      gridArea: `${Math.floor(i / 2) + 1} / ${(i % 2) + 1} / ${Math.floor(i / 2) + 2} / ${(i % 2) + 2}`,
    };
  };

  const startDrag = (axis: 'col' | 'row') => (e: React.PointerEvent) => {
    e.preventDefault();
    const box = host.current?.getBoundingClientRect();
    if (!box) return;
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const f =
        axis === 'col' ? (ev.clientX - box.left) / box.width : (ev.clientY - box.top) / box.height;
      p.onSplits({ [axis]: f });
    };
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
  };

  return (
    <div
      ref={host}
      className={`layout-grid layout-${p.layoutId}`}
      data-testid="layout-grid"
      data-layout={p.layoutId}
      style={style}
    >
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="layout-slot" style={place(i)}>
          {p.render(i)}
        </div>
      ))}
      {hasCol && (
        <div
          className="layout-divider col"
          data-testid="layout-divider-col"
          role="separator"
          aria-orientation="vertical"
          style={{
            left: `calc(${col * 100}% - 3px)`,
            top: 0,
            bottom: 0,
          }}
          onPointerDown={startDrag('col')}
        />
      )}
      {hasRow && !two && (
        <div
          className="layout-divider row"
          data-testid="layout-divider-row"
          role="separator"
          aria-orientation="horizontal"
          style={{
            top: `calc(${row * 100}% - 3px)`,
            left: p.layoutId === '3' ? `${col * 100}%` : 0,
            right: 0,
          }}
          onPointerDown={startDrag('row')}
        />
      )}
      {p.layoutId === '2h' && (
        <div
          className="layout-divider row"
          data-testid="layout-divider-row"
          role="separator"
          aria-orientation="horizontal"
          style={{ top: `calc(${row * 100}% - 3px)`, left: 0, right: 0 }}
          onPointerDown={startDrag('row')}
        />
      )}
    </div>
  );
}
