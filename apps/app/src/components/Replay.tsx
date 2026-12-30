import { useChartView } from '../state/useChartView';
import { useRef, useState } from 'react';
import type { ChartLayout, TimeRange } from '@openwick/chart';
import {
  REPLAY_SPEEDS,
  indexAtTime,
  type ReplayEngine,
  type ReplaySpeed,
  type ReplayView,
} from '../replay/engine';
import type { Cell } from '../state/useCell';
import { Icon } from './icons';
import { IconButton } from './ui';

const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');

export const speedLabel = (s: number) =>
  s === 0 ? 'Bar by bar' : `${s} bar${s === 1 ? '' : 's'}/s`;

/** Top-bar "Replay" toggle: starts the start-point picker, or leaves replay. */
export function ReplayButton({ cell }: { cell: Cell }) {
  const on = cell.replay.active || cell.replay.picking;
  return (
    <button
      type="button"
      className={`text-btn replay-btn${on ? ' active' : ''}`}
      data-testid="replay-button"
      aria-pressed={on}
      disabled={!cell.ready}
      data-tip="Replay: step through history bar by bar (no look-ahead)"
      onClick={() => {
        if (cell.replay.active) cell.replay.exit();
        else if (cell.replay.picking) cell.replay.cancelPick();
        else cell.replay.startPick();
      }}
    >
      <Icon name="replay" />
      <span>Replay</span>
    </button>
  );
}

/** Playback controls for the focused cell; shown while picking a start point or replaying. */
export function ReplayBar({ cell }: { cell: Cell }) {
  const v: ReplayView | null = cell.replay.view;
  const engine = cell.replay.engine;
  const [date, setDate] = useState('');
  if (!v) {
    if (!cell.replay.picking) return null;
    const goDate = () => {
      const t = Date.parse(date.length === 10 ? `${date}T00:00:00Z` : `${date}Z`);
      if (Number.isFinite(t)) cell.replay.start({ time: t });
    };
    return (
      <div className="replay-bar" data-testid="replay-bar" role="toolbar" aria-label="Replay">
        <span className="replay-hint" data-testid="replay-hint">
          <Icon name="scissors" size={15} /> Click a bar on the chart to start the replay there
        </span>
        <span className="sep" />
        <input
          type="datetime-local"
          className="replay-date"
          data-testid="replay-date"
          aria-label="Replay start date (UTC)"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        <button
          type="button"
          className="btn"
          data-testid="replay-date-go"
          disabled={!date}
          onClick={goDate}
        >
          Start at date
        </button>
        <span className="spacer" />
        <button
          type="button"
          className="btn"
          data-testid="replay-exit"
          onClick={cell.replay.cancelPick}
        >
          Cancel
        </button>
      </div>
    );
  }
  const e = () => engine.current as ReplayEngine;
  const time = cell.replay.cutoff;
  return (
    <div className="replay-bar" data-testid="replay-bar" role="toolbar" aria-label="Replay">
      <IconButton
        icon="stepBack"
        label="Step back (Shift+Left)"
        testId="replay-back"
        onClick={() => e().step(-1)}
        disabled={v.cursor <= 0}
      />
      <IconButton
        icon={v.playing ? 'pause' : 'play'}
        label={v.playing ? 'Pause (Space)' : 'Play (Space)'}
        testId="replay-play"
        active={v.playing}
        onClick={() => e().toggle()}
        disabled={v.atEnd}
      />
      <IconButton
        icon="stepForward"
        label="Step forward (Shift+Right)"
        testId="replay-step"
        onClick={() => e().step(1)}
        disabled={v.atEnd}
      />
      <select
        className="replay-speed"
        data-testid="replay-speed"
        aria-label="Replay speed"
        value={v.speed}
        onChange={(ev) => e().setSpeed(Number(ev.target.value) as ReplaySpeed)}
      >
        {REPLAY_SPEEDS.map((s) => (
          <option key={s} value={s}>
            {speedLabel(s)}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="btn"
        data-testid="replay-realtime"
        onClick={() => e().toEnd()}
        disabled={v.atEnd}
      >
        Jump to realtime
      </button>
      <span
        className="replay-status"
        data-testid="replay-status"
        data-cursor={v.cursor}
        data-total={v.total}
      >
        {time !== null ? fmt(time) : ''} · bar {v.count} / {v.total}
      </span>
      <span className="spacer" />
      <button
        type="button"
        className="btn"
        data-testid="replay-exit"
        onClick={() => cell.replay.exit()}
      >
        Exit replay
      </button>
    </div>
  );
}

function timeToX(t: number, view: TimeRange, layout: ChartLayout): number {
  return ((t - view.from) / (view.to - view.from)) * layout.plotWidth;
}
function xToTime(x: number, view: TimeRange, layout: ChartLayout): number {
  return view.from + (x / layout.plotWidth) * (view.to - view.from);
}

/** Over the chart: the start-point picker, then the cut-off line with a draggable scissors handle. */
export function ReplayOverlay({ cell }: { cell: Cell }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  const view = useChartView(cell.chart);
  const { layout } = cell;
  if (!layout || !view || view.to <= view.from) return null;
  const plotH = layout.height - layout.timeAxisHeight;
  const full = cell.data.candlesRef.current;
  const localX = (e: { clientX: number }) =>
    e.clientX - (ref.current?.getBoundingClientRect().left ?? 0);
  const snapX = (x: number): number | null => {
    if (x < 0 || x > layout.plotWidth || full.length === 0) return null;
    const i = indexAtTime(full, xToTime(x, view, layout));
    const bar = full[i];
    return bar ? timeToX(bar.time, view, layout) : null;
  };

  if (cell.replay.picking) {
    return (
      <div
        ref={ref}
        className="replay-pick"
        data-testid="replay-pick"
        style={{ width: layout.plotWidth, height: plotH }}
        onPointerMove={(e) => setHover(snapX(localX(e)))}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => {
          const x = localX(e);
          if (snapX(x) === null) return;
          cell.replay.start({ time: xToTime(x, view, layout) });
        }}
      >
        {hover !== null && (
          <div className="replay-cut pick" style={{ left: hover }}>
            <span className="replay-handle">
              <Icon name="scissors" size={14} />
            </span>
          </div>
        )}
      </div>
    );
  }

  const cutoff = cell.replay.cutoff;
  if (!cell.replay.active || cutoff === null) return null;
  const x = timeToX(cutoff, view, layout);
  if (x < -20 || x > layout.plotWidth + 20) return null;
  return (
    <div ref={ref} className="replay-layer" style={{ width: layout.plotWidth, height: plotH }}>
      <div className="replay-future" style={{ left: x }} />
      <div className="replay-cut" data-testid="replay-cutoff" style={{ left: x }}>
        <span
          className={`replay-handle grab${drag ? ' dragging' : ''}`}
          data-testid="replay-handle"
          title="Drag to move the cut-off"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setDrag(true);
          }}
          onPointerMove={(e) => {
            if (!drag) return;
            const t = xToTime(localX(e), view, layout);
            cell.replay.engine.current?.seekTime(t);
          }}
          onPointerUp={() => setDrag(false)}
        >
          <Icon name="scissors" size={14} />
        </span>
      </div>
    </div>
  );
}
