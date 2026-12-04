import type { DrawingTool } from '@openwick/chart';
import type { IconName } from './icons';
import { IconButton } from './ui';

const TOOLS: { tool: DrawingTool; icon: IconName; label: string }[] = [
  { tool: 'cursor', icon: 'cursor', label: 'Arrow' },
  { tool: 'crosshair', icon: 'crosshair', label: 'Crosshair' },
];
const DRAW: { tool: DrawingTool; icon: IconName; label: string }[] = [
  { tool: 'trend', icon: 'trend', label: 'Trend line (Alt+T)' },
  { tool: 'ray', icon: 'ray', label: 'Ray' },
  { tool: 'hline', icon: 'hline', label: 'Horizontal line (Alt+H)' },
  { tool: 'vline', icon: 'vline', label: 'Vertical line (Alt+V)' },
  { tool: 'rect', icon: 'rect', label: 'Rectangle' },
  { tool: 'fib', icon: 'fib', label: 'Fib retracement (Alt+F)' },
  { tool: 'text', icon: 'text', label: 'Text note' },
  { tool: 'measure', icon: 'measure', label: 'Measure (Shift+drag)' },
];

export function DrawingToolbar(p: {
  tool: DrawingTool;
  magnet: boolean;
  stay: boolean;
  locked: boolean;
  hidden: boolean;
  onTool(t: DrawingTool): void;
  onMagnet(): void;
  onStay(): void;
  onLock(): void;
  onHide(): void;
  onDeleteAll(): void;
}) {
  return (
    <nav className="drawbar" aria-label="Drawing tools">
      {TOOLS.map((t) => (
        <IconButton
          key={t.tool}
          icon={t.icon}
          label={t.label}
          active={p.tool === t.tool}
          onClick={() => p.onTool(t.tool)}
          size={20}
          tipSide="right"
        />
      ))}
      <span className="drawbar-sep" />
      {DRAW.map((t) => (
        <IconButton
          key={t.tool}
          icon={t.icon}
          label={t.label}
          active={p.tool === t.tool}
          onClick={() => p.onTool(p.tool === t.tool ? 'crosshair' : t.tool)}
          size={20}
          tipSide="right"
        />
      ))}
      <span className="drawbar-sep" />
      <IconButton
        icon="magnet"
        label="Magnet: snap to OHLC"
        active={p.magnet}
        onClick={p.onMagnet}
        size={20}
        tipSide="right"
      />
      <IconButton
        icon="pencil"
        label={p.stay ? 'Stay in drawing mode: on' : 'Stay in drawing mode: off'}
        active={p.stay}
        onClick={p.onStay}
        size={20}
        tipSide="right"
      />
      <IconButton
        icon={p.locked ? 'lock' : 'unlock'}
        label={p.locked ? 'Unlock drawings' : 'Lock all drawings'}
        active={p.locked}
        onClick={p.onLock}
        size={20}
        tipSide="right"
      />
      <IconButton
        icon={p.hidden ? 'eyeOff' : 'eye'}
        label={p.hidden ? 'Show drawings' : 'Hide all drawings'}
        active={p.hidden}
        onClick={p.onHide}
        size={20}
        tipSide="right"
      />
      <IconButton
        icon="trash"
        label="Remove all drawings"
        onClick={p.onDeleteAll}
        size={20}
        tipSide="right"
      />
    </nav>
  );
}
