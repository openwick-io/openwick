import { useState, type ComponentProps } from 'react';
import { toolDef, type DashStyle } from '@openwick/chart';
import { DrawingSettings } from '../DrawingSettings';
import { Icon } from '../icons';
import { Sheet } from './Sheet';

const WIDTHS = [1, 1.5, 2, 3, 4];
const DASHES: DashStyle[] = ['solid', 'dashed', 'dotted'];
const next = <T,>(list: T[], v: T) => list[(list.indexOf(v) + 1) % list.length] as T;

/**
 * The selected drawing's toolbar on a phone: a small row of touch-sized buttons (colour, width, line style, all
 * settings, lock, delete). Everything else (extend, levels, text, templates, alerts) is in the settings sheet.
 */
export function PhoneDrawingBar(p: ComponentProps<typeof DrawingSettings>) {
  const d = p.drawing;
  const [sheet, setSheet] = useState(false);
  const sticker = d.type === 'sticker';
  const width = d.width ?? 1.5;
  const dash = d.dash ?? 'solid';
  return (
    <>
      <div
        className="ph-drawbar"
        role="toolbar"
        aria-label="Drawing settings"
        data-testid="drawing-settings"
      >
        {!d.locked && (
          <>
            <label className="ph-drawbar-btn" aria-label="Drawing colour">
              <span className="ph-drawbar-swatch" style={{ background: d.color }} />
              <input
                type="color"
                data-testid="drawing-color"
                value={/^#[0-9a-f]{6}$/i.test(d.color) ? d.color : '#5d9cff'}
                onChange={(e) => p.onChange({ color: e.target.value })}
              />
            </label>
            {!sticker && (
              <>
                <button
                  type="button"
                  className="ph-drawbar-btn"
                  aria-label={`Line width ${width}px`}
                  data-testid="drawing-width"
                  onClick={() => p.onChange({ width: next(WIDTHS, width) })}
                >
                  <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
                    <line
                      x1="3"
                      y1="11"
                      x2="19"
                      y2="11"
                      stroke="currentColor"
                      strokeWidth={width}
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
                <button
                  type="button"
                  className="ph-drawbar-btn"
                  aria-label={`Line style ${dash}`}
                  data-testid="drawing-dash"
                  onClick={() => p.onChange({ dash: next(DASHES, dash) })}
                >
                  <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
                    <line
                      x1="3"
                      y1="11"
                      x2="19"
                      y2="11"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeDasharray={
                        dash === 'dashed' ? '5 3' : dash === 'dotted' ? '1.5 3' : undefined
                      }
                      strokeLinecap={dash === 'dotted' ? 'round' : 'butt'}
                    />
                  </svg>
                </button>
              </>
            )}
            <button
              type="button"
              className="ph-drawbar-btn"
              aria-label="All settings"
              data-testid="drawing-sheet"
              onClick={() => setSheet(true)}
            >
              <Icon name="settings" size={18} />
            </button>
          </>
        )}
        <button
          type="button"
          className={`ph-drawbar-btn${d.locked ? ' active' : ''}`}
          aria-pressed={!!d.locked}
          aria-label={d.locked ? 'Unlock drawing' : 'Lock drawing'}
          data-testid="drawing-lock"
          onClick={() => p.onChange({ locked: !d.locked })}
        >
          <Icon name={d.locked ? 'lock' : 'unlock'} size={18} />
        </button>
        <button
          type="button"
          className="ph-drawbar-btn danger"
          aria-label="Delete drawing"
          data-testid="drawing-delete"
          onClick={p.onDelete}
        >
          <Icon name="trash" size={18} />
        </button>
      </div>
      {sheet && (
        <Sheet
          title={toolDef(d.type).label}
          onClose={() => setSheet(false)}
          testId="ph-sheet-drawing"
        >
          <div className="ph-drawsheet">
            <DrawingSettings {...p} />
          </div>
        </Sheet>
      )}
    </>
  );
}
