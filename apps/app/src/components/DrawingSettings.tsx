import { useState } from 'react';
import {
  STICKERS,
  levelColor,
  toolDef,
  toolFillable,
  toolHasLabels,
  type Chart,
  type DashStyle,
  type Drawing,
} from '@openwick/chart';
import type { DrawingPrefsApi } from '../state/drawingPrefs';
import { Icon } from './icons';

const WIDTHS = [1, 1.5, 2, 3, 4];
const DASHES: { v: DashStyle; label: string }[] = [
  { v: 'solid', label: 'Solid' },
  { v: 'dashed', label: 'Dashed' },
  { v: 'dotted', label: 'Dotted' },
];

/** Floating style bar for the selected drawing: colour, width, dash, extend, fib levels, text, delete. */
export function DrawingSettings(p: {
  drawing: Drawing;
  chart: Chart | null;
  dp: DrawingPrefsApi;
  onChange(patch: Partial<Omit<Drawing, 'id' | 'type'>>): void;
  onEditText(): void;
  onDelete(): void;
  /** Offered for line-like drawings: opens the alert dialog for this drawing. */
  onAlert?(): void;
}) {
  const d = p.drawing;
  const def = toolDef(d.type);
  const [levelsOpen, setLevelsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [tplName, setTplName] = useState('');
  const { dp, chart } = p;
  const templates = dp.prefs.templates.filter((t) => t.type === d.type);
  const hasDefault = !!dp.prefs.defaults[d.type];
  const sticker = d.type === 'sticker';
  const fillable = toolFillable(d.type) && !sticker;
  const labelled = toolHasLabels(d.type);
  const textual = !!def.needsText || labelled || sticker;
  const enabled = d.levels && d.levels.length ? d.levels : def.levels?.defaults;
  return (
    <div
      className="drawset"
      role="toolbar"
      aria-label="Drawing settings"
      data-testid="drawing-settings"
    >
      <span className="drawset-name">{def.label}</span>
      <button
        type="button"
        className={`drawset-btn${d.locked ? ' active' : ''}`}
        aria-pressed={!!d.locked}
        aria-label={d.locked ? 'Unlock drawing' : 'Lock drawing'}
        data-testid="drawing-lock"
        onClick={() => p.onChange({ locked: !d.locked })}
      >
        <Icon name={d.locked ? 'lock' : 'unlock'} size={14} />
      </button>
      {d.locked ? null : (
        <>
          <label className="drawset-color" data-tip="Colour" data-tip-side="bottom">
            <input
              type="color"
              aria-label="Drawing colour"
              data-testid="drawing-color"
              value={/^#[0-9a-f]{6}$/i.test(d.color) ? d.color : '#5d9cff'}
              onChange={(e) => p.onChange({ color: e.target.value })}
            />
          </label>
          {!sticker && (
            <>
              <select
                aria-label="Line width"
                data-testid="drawing-width"
                value={d.width ?? 1.5}
                onChange={(e) => p.onChange({ width: Number(e.target.value) })}
              >
                {WIDTHS.map((w) => (
                  <option key={w} value={w}>
                    {w}px
                  </option>
                ))}
              </select>
              <select
                aria-label="Line style"
                data-testid="drawing-dash"
                value={d.dash ?? 'solid'}
                onChange={(e) => p.onChange({ dash: e.target.value as DashStyle })}
              >
                {DASHES.map((x) => (
                  <option key={x.v} value={x.v}>
                    {x.label}
                  </option>
                ))}
              </select>
            </>
          )}
          {def.extend && (
            <>
              <button
                type="button"
                className={`drawset-btn${d.extendLeft ? ' active' : ''}`}
                aria-pressed={!!d.extendLeft}
                data-testid="drawing-extend-left"
                onClick={() => p.onChange({ extendLeft: !d.extendLeft })}
              >
                ⟵ Extend
              </button>
              <button
                type="button"
                className={`drawset-btn${d.extendRight ? ' active' : ''}`}
                aria-pressed={!!d.extendRight}
                data-testid="drawing-extend-right"
                onClick={() => p.onChange({ extendRight: !d.extendRight })}
              >
                Extend ⟶
              </button>
            </>
          )}
          {def.levels && (
            <div className="drawset-levels">
              <button
                type="button"
                className="drawset-btn"
                aria-expanded={levelsOpen}
                data-testid="drawing-levels"
                onClick={() => setLevelsOpen((o) => !o)}
              >
                Levels
              </button>
              {levelsOpen && (
                <div className="drawset-pop" role="group" aria-label="Levels">
                  {def.levels.all.map((l) => (
                    <label key={l} className="drawset-level">
                      <input
                        type="checkbox"
                        data-testid={`drawing-level-${l}`}
                        checked={!!enabled?.includes(l)}
                        onChange={(e) => {
                          const cur = new Set(enabled ?? []);
                          if (e.target.checked) cur.add(l);
                          else cur.delete(l);
                          p.onChange({ levels: [...cur].sort((a, b) => a - b) });
                        }}
                      />
                      <input
                        type="color"
                        className="drawset-levelcolor"
                        aria-label={`Colour of level ${l}`}
                        data-testid={`drawing-level-color-${l}`}
                        value={(d.levelColors?.[String(l)] ?? levelColor(l)).slice(0, 7)}
                        onChange={(e) =>
                          p.onChange({
                            levelColors: { ...d.levelColors, [String(l)]: e.target.value },
                          })
                        }
                      />
                      {l}
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}
          {fillable && (
            <label className="drawset-range" data-tip="Fill opacity" data-tip-side="bottom">
              Fill
              <input
                type="range"
                min={0}
                max={100}
                aria-label="Fill opacity"
                data-testid="drawing-fill"
                value={Math.round((d.fillAlpha ?? 0.15) * 100)}
                onChange={(e) => p.onChange({ fillAlpha: Number(e.target.value) / 100 })}
              />
            </label>
          )}
          {textual && (
            <select
              aria-label="Font size"
              data-testid="drawing-font-size"
              value={d.fontSize ?? 0}
              onChange={(e) => p.onChange({ fontSize: Number(e.target.value) || undefined })}
            >
              <option value={0}>Auto size</option>
              {[10, 12, 14, 16, 20, 26, 34, 48].map((n) => (
                <option key={n} value={n}>
                  {n}px text
                </option>
              ))}
            </select>
          )}
          {labelled && (
            <button
              type="button"
              className={`drawset-btn${d.showLabels === false ? '' : ' active'}`}
              aria-pressed={d.showLabels !== false}
              data-testid="drawing-labels"
              onClick={() => p.onChange({ showLabels: d.showLabels === false })}
            >
              Labels
            </button>
          )}
          {d.type === 'sticker' && (
            <div className="drawset-stickers" role="group" aria-label="Sticker">
              {STICKERS.map((s, i) => (
                <button
                  key={s}
                  type="button"
                  className={`drawset-sticker${(d.text || STICKERS[0]) === s ? ' active' : ''}`}
                  data-testid={`drawing-sticker-${i}`}
                  aria-label={`Sticker ${s}`}
                  onClick={() => p.onChange({ text: s })}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
          {def.needsText && (
            <button
              type="button"
              className="drawset-btn"
              data-testid="drawing-edit-text"
              onClick={p.onEditText}
            >
              Edit text
            </button>
          )}
          <div className="drawset-levels">
            <button
              type="button"
              className="drawset-btn"
              aria-expanded={moreOpen}
              aria-haspopup="menu"
              data-testid="drawing-more"
              onClick={() => setMoreOpen((o) => !o)}
            >
              More
            </button>
            {moreOpen && (
              <div
                className="drawset-pop drawset-more"
                role="menu"
                aria-label="More drawing actions"
              >
                <button
                  type="button"
                  className="drawset-btn"
                  data-testid="drawing-duplicate"
                  onClick={() => chart?.duplicateDrawing(d.id)}
                >
                  Duplicate
                </button>
                <button
                  type="button"
                  className="drawset-btn"
                  data-testid="drawing-front"
                  onClick={() => chart?.bringToFront(d.id)}
                >
                  Bring to front
                </button>
                <button
                  type="button"
                  className="drawset-btn"
                  data-testid="drawing-back"
                  onClick={() => chart?.sendToBack(d.id)}
                >
                  Send to back
                </button>
                <button
                  type="button"
                  className="drawset-btn"
                  data-testid="drawing-default-save"
                  onClick={() => dp.setDefault(d)}
                >
                  Use style for new {def.label}
                </button>
                {hasDefault && (
                  <button
                    type="button"
                    className="drawset-btn"
                    data-testid="drawing-default-clear"
                    onClick={() => dp.clearDefault(d.type)}
                  >
                    Reset tool default
                  </button>
                )}
                <div className="drawset-tpl-title">Templates</div>
                {templates.map((t) => (
                  <div className="drawset-tpl" key={t.id}>
                    <button
                      type="button"
                      className="drawset-btn"
                      data-testid={`drawing-template-apply-${t.name}`}
                      onClick={() => dp.applyTemplate(d.id, t)}
                    >
                      {t.name}
                    </button>
                    <button
                      type="button"
                      className="drawset-btn"
                      aria-label={`Delete template ${t.name}`}
                      data-testid={`drawing-template-delete-${t.name}`}
                      onClick={() => dp.deleteTemplate(t.id)}
                    >
                      x
                    </button>
                  </div>
                ))}
                <div className="drawset-tpl">
                  <input
                    className="drawset-input"
                    placeholder="Template name"
                    aria-label="Template name"
                    data-testid="drawing-template-name"
                    value={tplName}
                    onChange={(e) => setTplName(e.target.value)}
                  />
                  <button
                    type="button"
                    className="drawset-btn"
                    disabled={!tplName.trim()}
                    data-testid="drawing-template-save"
                    onClick={() => {
                      dp.saveTemplate(d, tplName, !!def.needsText);
                      setTplName('');
                    }}
                  >
                    Save
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
      {p.onAlert && (
        <button
          type="button"
          className="drawset-btn"
          aria-label="Alert on this line"
          data-tip="Alert on this line"
          data-testid="drawing-alert"
          onClick={p.onAlert}
        >
          <Icon name="bell" size={15} />
        </button>
      )}
      <button
        type="button"
        className="drawset-btn"
        aria-label="Delete drawing"
        data-testid="drawing-delete"
        onClick={p.onDelete}
      >
        <Icon name="trash" size={15} />
      </button>
    </div>
  );
}
