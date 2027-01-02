import {
  MAX_CELLS,
  leaves,
  moveLeaf,
  removeLeaf,
  splitLeaf,
  template,
  type LayoutId,
  type LayoutTree,
  type Side,
} from './layoutTree';
import {
  CELL_KEYS,
  cellOf,
  type CellConfig,
  type LayoutPreset,
  type LayoutSync,
  type Workspace,
} from './workspace';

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
  const shown = leaves(ws.tree);
  const cells = ws.cells.map((c, i) => {
    if (i === ws.focused) return { ...c, ...cellPatch };
    if (!shown.includes(i)) return c;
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
  if (index === ws.focused || !leaves(ws.tree).includes(index)) return ws;
  return mirror({ ...ws, focused: index });
}

/** Show another arrangement; the focus stays on its chart when that is still there. */
export function setTree(ws: Workspace, tree: LayoutTree): Workspace {
  if (tree === ws.tree) return ws;
  const shown = leaves(tree);
  const focused = shown.includes(ws.focused) ? ws.focused : (shown[shown.length - 1] as number);
  return mirror({ ...ws, tree, focused });
}

/** Give the other visible charts the symbol / timeframe of the focused one. */
function align(ws: Workspace, sync: Partial<LayoutSync>): Workspace {
  if (!sync.symbol && !sync.timeframe) return ws;
  const { symbol, timeframe } = ws.cells[ws.focused] as CellConfig;
  const shared = { ...(sync.symbol && { symbol }), ...(sync.timeframe && { timeframe }) };
  const shown = leaves(ws.tree);
  return { ...ws, cells: ws.cells.map((c, i) => (shown.includes(i) ? { ...c, ...shared } : c)) };
}

/** One of the ready-made arrangements: the open charts first, then the ones closed before. */
export function setLayoutId(ws: Workspace, id: LayoutId): Workspace {
  const open = leaves(ws.tree);
  const closed = ws.cells.map((_, i) => i).filter((i) => !open.includes(i));
  return align(setTree(ws, template(id, [...open, ...closed])), ws.sync);
}

export const canAddChart = (ws: Workspace): boolean => leaves(ws.tree).length < MAX_CELLS;

/** Split a chart: the new one shows the same market, without indicators, and gets the focus. */
export function addChart(ws: Workspace, at: number, side: Side): Workspace {
  const open = leaves(ws.tree);
  const closed = ws.cells.map((_, i) => i).filter((i) => !open.includes(i));
  // Closed charts can come back with a layout: keep the ones with indicators as long as possible.
  const plain = (i: number) => !ws.cells[i]?.studies.length && !ws.cells[i]?.scripts.length;
  const slot = closed.find(plain) ?? closed[0];
  const from = ws.cells[at];
  if (slot === undefined || !from || !open.includes(at)) return ws;
  const cell: CellConfig = {
    ...cellOf(from),
    studies: [],
    scripts: [],
    paneWeights: {},
    compare: undefined,
  };
  return mirror({
    ...ws,
    tree: splitLeaf(ws.tree, at, side, slot),
    cells: ws.cells.map((c, i) => (i === slot ? cell : c)),
    focused: slot,
  });
}

export function closeChart(ws: Workspace, slot: number): Workspace {
  return setTree(ws, removeLeaf(ws.tree, slot));
}

export function moveChart(
  ws: Workspace,
  slot: number,
  target: number,
  zone: Side | 'center',
): Workspace {
  return setTree(ws, moveLeaf(ws.tree, slot, target, zone));
}

export function setSync(ws: Workspace, patch: Partial<LayoutSync>): Workspace {
  return align({ ...ws, sync: { ...ws.sync, ...patch } }, patch);
}

/** Also different on two devices at the same moment (account sync). */
export function newPresetId(): string {
  const r = crypto.getRandomValues(new Uint32Array(2));
  return `lp-${Date.now().toString(36)}${r[0]!.toString(36)}${r[1]!.toString(36)}`;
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
    tree: ws.tree,
    cells: ws.cells,
    sync: ws.sync,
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
    tree: p.tree,
    cells: p.cells,
    sync: p.sync,
    focused: leaves(p.tree)[0] as number,
  });
}
