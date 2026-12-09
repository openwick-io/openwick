import {
  CELL_KEYS,
  DEFAULT_SPLITS,
  cellOf,
  layoutCellCount,
  sanitizeSplits,
  type CellConfig,
  type LayoutId,
  type LayoutPreset,
  type LayoutSplits,
  type LayoutSync,
  type Workspace,
} from './workspace';

export { LAYOUT_IDS, layoutCellCount, type LayoutId } from './workspace';

export const LAYOUT_LABEL: Record<LayoutId, string> = {
  '1': 'Single chart',
  '2v': '2 charts side by side',
  '2h': '2 charts stacked',
  '3': '3 charts',
  '4': '4 charts (2x2)',
};

/** Pure workspace transitions for layouts. Each returns a new Workspace with the focused-cell mirror intact. */

const CELL_KEY_SET = new Set<string>(CELL_KEYS);

/** Re-derive the top-level mirror from cells[focused]. */
export function mirror(ws: Workspace): Workspace {
  return { ...ws, ...cellOf(ws.cells[ws.focused] as CellConfig) };
}

/**
 * Apply a partial workspace update. Fields that belong to a chart go to the focused cell (and, with symbol /
 * timeframe sync on, to every visible cell); everything else is global.
 */
export function applyPatch(ws: Workspace, patch: Partial<Workspace>): Workspace {
  const cellPatch: Partial<CellConfig> = {};
  for (const k of Object.keys(patch))
    if (CELL_KEY_SET.has(k))
      (cellPatch as Record<string, unknown>)[k] = (patch as Record<string, unknown>)[k];
  const next = { ...ws, ...patch };
  if (Object.keys(cellPatch).length === 0) return next;
  const count = layoutCellCount(ws.layoutId);
  const cells = ws.cells.map((c, i) => {
    if (i === ws.focused) return { ...c, ...cellPatch };
    if (i >= count) return c;
    const shared: Partial<CellConfig> = {};
    if (ws.sync.symbol && cellPatch.symbol) shared.symbol = cellPatch.symbol;
    if (ws.sync.timeframe && cellPatch.timeframe) shared.timeframe = cellPatch.timeframe;
    return Object.keys(shared).length ? { ...c, ...shared } : c;
  });
  return mirror({ ...next, cells });
}

/** Patch one specific cell (events from a chart that is not the focused one). */
export function applyCellPatch(
  ws: Workspace,
  index: number,
  patch: Partial<CellConfig>,
): Workspace {
  if (index === ws.focused) return applyPatch(ws, patch);
  if (index < 0 || index >= ws.cells.length) return ws;
  return { ...ws, cells: ws.cells.map((c, i) => (i === index ? { ...c, ...patch } : c)) };
}

export function focusCell(ws: Workspace, index: number): Workspace {
  if (index === ws.focused || index < 0 || index >= layoutCellCount(ws.layoutId)) return ws;
  return mirror({ ...ws, focused: index });
}

export function setLayoutId(ws: Workspace, id: LayoutId): Workspace {
  if (id === ws.layoutId) return ws;
  const focused = Math.min(ws.focused, layoutCellCount(id) - 1);
  return mirror({ ...ws, layoutId: id, focused });
}

export function setSync(ws: Workspace, patch: Partial<LayoutSync>): Workspace {
  const sync = { ...ws.sync, ...patch };
  let next: Workspace = { ...ws, sync };
  // Turning symbol/timeframe sync on aligns the other visible cells with the focused one.
  const fc = ws.cells[ws.focused] as CellConfig;
  const count = layoutCellCount(ws.layoutId);
  next = {
    ...next,
    cells: next.cells.map((c, i) =>
      i === ws.focused || i >= count
        ? c
        : {
            ...c,
            ...(patch.symbol ? { symbol: fc.symbol } : {}),
            ...(patch.timeframe ? { timeframe: fc.timeframe } : {}),
          },
    ),
  };
  return next;
}

export function setSplits(ws: Workspace, splits: Partial<LayoutSplits>): Workspace {
  return { ...ws, splits: sanitizeSplits({ ...ws.splits, ...splits }) };
}

let presetCounter = 0;
export function newPresetId(): string {
  presetCounter = (presetCounter + 1) % 1e6;
  return `lp-${Date.now().toString(36)}${presetCounter.toString(36)}`;
}

const cleanName = (n: string) => n.trim().slice(0, 60);

/** Save the current arrangement under `name` (an existing preset with that name is overwritten). */
export function savePreset(ws: Workspace, name: string, id: string = newPresetId()): Workspace {
  const nm = cleanName(name);
  if (!nm) return ws;
  const existing = ws.presets.find((p) => p.name.toLowerCase() === nm.toLowerCase());
  const preset: LayoutPreset = {
    id: existing?.id ?? id,
    name: nm,
    layoutId: ws.layoutId,
    cells: ws.cells,
    sync: ws.sync,
    splits: ws.splits,
  };
  return {
    ...ws,
    presets: existing
      ? ws.presets.map((p) => (p.id === existing.id ? preset : p))
      : [...ws.presets, preset],
  };
}

export function renamePreset(ws: Workspace, id: string, name: string): Workspace {
  const nm = cleanName(name);
  if (!nm) return ws;
  return { ...ws, presets: ws.presets.map((p) => (p.id === id ? { ...p, name: nm } : p)) };
}

export function deletePreset(ws: Workspace, id: string): Workspace {
  return { ...ws, presets: ws.presets.filter((p) => p.id !== id) };
}

export function loadPreset(ws: Workspace, id: string): Workspace {
  const p = ws.presets.find((x) => x.id === id);
  if (!p) return ws;
  return mirror({
    ...ws,
    layoutId: p.layoutId,
    cells: p.cells,
    sync: p.sync,
    splits: p.splits,
    focused: 0,
  });
}

export { DEFAULT_SPLITS };
