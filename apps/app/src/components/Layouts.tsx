import { useRef, useState } from 'react';
import { LAYOUT_LABEL } from '../state/layouts';
import {
  LAYOUT_IDS,
  leaves,
  measure,
  template,
  templateOf,
  type LayoutId,
  type LayoutTree,
} from '../state/layoutTree';
import type { LayoutPreset, LayoutSync } from '../state/workspace';
import { Icon } from './icons';
import { useDismiss } from './ui';

/** Tiny picture of an arrangement. */
function LayoutGlyph({ tree }: { tree: LayoutTree }) {
  return (
    <svg
      width="24"
      height="18"
      viewBox="0 0 24 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      aria-hidden="true"
    >
      {[...measure(tree).slots].map(([slot, b]) => (
        <rect
          key={slot}
          x={1 + b.x * 22 + (b.x > 0 ? 0.6 : 0)}
          y={1 + b.y * 16 + (b.y > 0 ? 0.6 : 0)}
          width={Math.max(1, b.w * 22 - (b.x > 0 ? 0.6 : 0) - (b.x + b.w < 0.999 ? 0.6 : 0))}
          height={Math.max(1, b.h * 16 - (b.y > 0 ? 0.6 : 0) - (b.y + b.h < 0.999 ? 0.6 : 0))}
          rx="1"
        />
      ))}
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
  tree: LayoutTree;
  sync: LayoutSync;
  presets: LayoutPreset[];
  /** Why the focused chart cannot be split to that side, if so. */
  noRight: string | null;
  noBelow: string | null;
  onLayout(id: LayoutId): void;
  onAdd(side: 'right' | 'bottom'): void;
  onClose(): void;
  onSync(patch: Partial<LayoutSync>): void;
  onSave(name: string): void;
  onLoad(id: string): void;
  onRename(id: string, name: string): void;
  onDelete(id: string): void;
}) {
  const single = 'slot' in p.tree;
  const current = templateOf(p.tree);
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
        className={`text-btn${!single ? ' active' : ''}`}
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
                className={`layout-opt${current === id ? ' on' : ''}`}
                data-testid={`layout-${id}`}
                aria-pressed={current === id}
                aria-label={LAYOUT_LABEL[id]}
                data-tip={LAYOUT_LABEL[id]}
                onClick={() => p.onLayout(id)}
              >
                <LayoutGlyph tree={template(id)} />
              </button>
            ))}
          </div>
          <div className="layout-edit">
            <button
              type="button"
              data-testid="layout-add-right"
              disabled={p.noRight !== null}
              title={p.noRight ?? undefined}
              onClick={() => p.onAdd('right')}
            >
              <Icon name="splitRight" size={16} /> Add right
            </button>
            <button
              type="button"
              data-testid="layout-add-below"
              disabled={p.noBelow !== null}
              title={p.noBelow ?? undefined}
              onClick={() => p.onAdd('bottom')}
            >
              <Icon name="splitDown" size={16} /> Add below
            </button>
            <button
              type="button"
              data-testid="layout-close-chart"
              disabled={single}
              onClick={p.onClose}
            >
              <Icon name="close" size={16} /> Close chart
            </button>
          </div>
          <div className="layout-sec">Sync across charts</div>
          {(Object.keys(SYNC_LABEL) as (keyof LayoutSync)[]).map((k) => (
            <label key={k} className="layout-check">
              <input
                type="checkbox"
                data-testid={`layout-sync-${k}`}
                checked={p.sync[k]}
                disabled={single}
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
                    <LayoutGlyph tree={pr.tree} />
                    <span>{pr.name}</span>
                    <small>{leaves(pr.tree).length}</small>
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
