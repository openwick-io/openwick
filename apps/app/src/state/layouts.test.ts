import { describe, expect, it } from 'vitest';
import {
  addChart,
  applyCellPatch,
  applyPatch,
  canAddChart,
  closeChart,
  deletePreset,
  focusCell,
  loadPreset,
  moveChart,
  renamePreset,
  savePreset,
  setLayoutId,
  setSync,
  setTree,
} from './layouts';
import {
  MAX_CELLS,
  leaves,
  measure,
  sanitizeTree,
  setRatio,
  template,
  templateOf,
  type LayoutTree,
} from './layoutTree';
import { applyUrlParams, defaultWorkspace, sanitizeWorkspace } from './workspace';

describe('layout migration', () => {
  it('a legacy single-chart workspace becomes cell 0 of layout 1', () => {
    const ws = sanitizeWorkspace({
      symbol: 'ethusdt',
      timeframe: '15m',
      chartType: 'line',
      studies: [{ id: 'a', type: 'rsi', params: {}, colors: {} }],
      paneWeights: { a: 2 },
    });
    expect(ws.tree).toEqual({ slot: 0 });
    expect(ws.focused).toBe(0);
    expect(ws.cells).toHaveLength(MAX_CELLS);
    expect(ws.cells[0]).toMatchObject({
      symbol: 'binance:ETHUSDT',
      timeframe: '15m',
      chartType: 'line',
    });
    expect(ws.cells[0]!.studies).toHaveLength(1);
    expect(ws.cells[0]!.paneWeights).toEqual({ a: 2 });
    expect(ws.cells[1]!.studies).toEqual([]);
  });
  it('round-trips a multi-chart workspace', () => {
    let ws = setLayoutId(defaultWorkspace(), '4');
    ws = focusCell(ws, 2);
    ws = applyPatch(ws, { symbol: 'SOLUSDT', timeframe: '5m' });
    const back = sanitizeWorkspace(JSON.parse(JSON.stringify(ws)));
    expect(back.tree).toEqual(ws.tree);
    expect(back.focused).toBe(2);
    expect(back.symbol).toBe('binance:SOLUSDT');
    expect(back.cells[2]).toMatchObject({ symbol: 'binance:SOLUSDT', timeframe: '5m' });
  });
  it('rejects junk layout state', () => {
    const ws = sanitizeWorkspace({
      layoutId: 'x',
      cells: 5,
      focused: 99,
      sync: 3,
      splits: { col: 9 },
    });
    expect(ws.tree).toEqual({ slot: 0 });
    expect(ws.focused).toBe(0);
    expect(ws.sync).toEqual({ crosshair: false, time: false, symbol: false, timeframe: false });
  });
  it('a focused index beyond the layout falls back to 0', () => {
    const ws = sanitizeWorkspace({ layoutId: '2v', cells: [{}, {}], focused: 3 });
    expect(ws.focused).toBe(0);
  });
  it('URL params update the focused cell too', () => {
    const ws = applyUrlParams(defaultWorkspace(), '?symbol=SOLUSDT&tf=4h');
    expect(ws.cells[0]).toMatchObject({ symbol: 'binance:SOLUSDT', timeframe: '4h' });
  });
});

describe('layout transitions', () => {
  it('patches go to the focused cell and keep the mirror', () => {
    let ws = setLayoutId(defaultWorkspace(), '2v');
    ws = focusCell(ws, 1);
    expect(ws.symbol).toBe(ws.cells[1]!.symbol);
    ws = applyPatch(ws, { chartType: 'area', theme: 'light' });
    expect(ws.cells[1]!.chartType).toBe('area');
    expect(ws.cells[0]!.chartType).toBe('candles');
    expect(ws.theme).toBe('light');
  });
  it('symbol and timeframe sync propagate to visible cells only', () => {
    let ws = setLayoutId(defaultWorkspace(), '2v');
    ws = setSync(ws, { symbol: true, timeframe: true });
    ws = applyPatch(ws, { symbol: 'XRPUSDT', timeframe: '1d' });
    expect(ws.cells[1]).toMatchObject({ symbol: 'XRPUSDT', timeframe: '1d' });
    expect(ws.cells[2]!.symbol).not.toBe('XRPUSDT');
  });
  it('turning symbol sync on aligns the other cells', () => {
    let ws = setLayoutId(defaultWorkspace(), '3');
    ws = setSync(ws, { symbol: true });
    expect(ws.cells[1]!.symbol).toBe(ws.cells[0]!.symbol);
    expect(ws.cells[2]!.symbol).toBe(ws.cells[0]!.symbol);
  });
  it('a smaller layout clamps the focus', () => {
    let ws = setLayoutId(defaultWorkspace(), '4');
    ws = focusCell(ws, 3);
    ws = setLayoutId(ws, '2h');
    expect(ws.focused).toBe(1);
  });
  it('applyCellPatch edits a non-focused cell without touching the mirror', () => {
    let ws = setLayoutId(defaultWorkspace(), '2v');
    ws = applyCellPatch(ws, 1, { paneWeights: { x: 1 } });
    expect(ws.cells[1]!.paneWeights).toEqual({ x: 1 });
    expect(ws.paneWeights).toEqual({});
  });
});

describe('presets', () => {
  it('saves, renames, loads and deletes', () => {
    let ws = setLayoutId(defaultWorkspace(), '4');
    ws = applyPatch(ws, { symbol: 'ADAUSDT' });
    ws = savePreset(ws, '  My grid ', 'p1');
    expect(ws.presets).toHaveLength(1);
    expect(ws.presets[0]!.name).toBe('My grid');
    ws = setLayoutId(ws, '1');
    ws = applyPatch(ws, { symbol: 'BTCUSDT' });
    ws = loadPreset(ws, 'p1');
    expect(templateOf(ws.tree)).toBe('4');
    expect(ws.symbol).toBe('ADAUSDT');
    ws = renamePreset(ws, 'p1', 'Renamed');
    expect(ws.presets[0]!.name).toBe('Renamed');
    ws = deletePreset(ws, 'p1');
    expect(ws.presets).toEqual([]);
  });
  it('saving under an existing name overwrites', () => {
    let ws = savePreset(defaultWorkspace(), 'A', 'p1');
    ws = setLayoutId(ws, '3');
    ws = savePreset(ws, 'a', 'p2');
    expect(ws.presets).toHaveLength(1);
    expect(ws.presets[0]).toMatchObject({ id: 'p1', tree: template('3') });
  });
  it('ignores empty names and survives sanitize', () => {
    expect(savePreset(defaultWorkspace(), '  ').presets).toEqual([]);
    const ws = savePreset(setLayoutId(defaultWorkspace(), '2h'), 'X', 'p1');
    expect(sanitizeWorkspace(JSON.parse(JSON.stringify(ws))).presets[0]).toMatchObject({
      name: 'X',
      tree: template('2h'),
    });
  });
});

describe('custom layouts', () => {
  const stored = (o: unknown) => sanitizeWorkspace(JSON.parse(JSON.stringify(o)));

  it('takes over the layouts, sizes and presets saved by older versions', () => {
    for (const id of ['1', '2v', '2h', '3', '4'] as const) {
      const old = { layoutId: id, cells: [{}, {}, {}, {}], splits: { col: 0.3, row: 0.7 } };
      const ws = stored({ ...old, focused: 0, presets: [{ id: 'p', name: 'Old', ...old }] });
      const want = template(id, undefined, { col: 0.3, row: 0.7 });
      expect(ws.tree).toEqual(want);
      expect(templateOf(ws.tree)).toBe(id);
      expect(ws.presets[0]!.tree).toEqual(want);
    }
  });

  it('adds a chart with the same market next to any chart, up to the limit', () => {
    let ws = applyPatch(defaultWorkspace(), { symbol: 'binance:ADAUSDT', timeframe: '4h' });
    ws = addChart(ws, 0, 'right');
    ws = addChart(ws, 1, 'bottom');
    expect(leaves(ws.tree)).toEqual([0, 1, 2]);
    expect(ws.focused).toBe(2);
    expect(ws.cells[2]).toMatchObject({ symbol: 'binance:ADAUSDT', timeframe: '4h', studies: [] });
    expect(ws.symbol).toBe('binance:ADAUSDT');
    while (canAddChart(ws)) ws = addChart(ws, ws.focused, 'right');
    expect(leaves(ws.tree)).toHaveLength(MAX_CELLS);
    expect(addChart(ws, 0, 'right')).toBe(ws);
    expect(stored(ws).tree).toEqual(ws.tree);
  });

  it('closes any chart but the last, also the first, and keeps the others in their slots', () => {
    let ws = setLayoutId(defaultWorkspace(), '4');
    ws = closeChart(ws, 0);
    expect(leaves(ws.tree)).toEqual([1, 2, 3]);
    expect(ws.focused).not.toBe(0);
    expect(ws.symbol).toBe(ws.cells[ws.focused]!.symbol);
    expect(stored(ws)).toMatchObject({ tree: ws.tree, focused: ws.focused });
    ws = savePreset(ws, 'No first', 'p');
    expect(loadPreset(setLayoutId(ws, '1'), 'p').focused).toBe(1);
    ws = closeChart(closeChart(ws, 2), 3);
    expect(ws.tree).toEqual({ slot: 1 });
    expect(closeChart(ws, 1)).toBe(ws);
  });

  it('moves a chart next to another one or swaps the two', () => {
    const ws = setLayoutId(defaultWorkspace(), '3');
    expect(leaves(moveChart(ws, 0, 2, 'center').tree)).toEqual([2, 1, 0]);
    const below = moveChart(ws, 0, 2, 'bottom').tree;
    expect(leaves(below)).toEqual([1, 2, 0]);
    const area = [...measure(below).slots.values()].reduce((n, b) => n + b.w * b.h, 0);
    expect(area).toBeCloseTo(1);
    expect(moveChart(ws, 0, 0, 'left')).toBe(ws);
    expect(moveChart(ws, 0, 7, 'left')).toBe(ws);
  });

  it('resizes one split and leaves the others alone', () => {
    const ws = setLayoutId(defaultWorkspace(), '4');
    const t = setTree(ws, setRatio(ws.tree, 'a', 0.25)).tree;
    const { slots } = measure(t);
    expect(slots.get(0)!.w).toBeCloseTo(0.25);
    expect(slots.get(2)!.w).toBeCloseTo(0.5);
  });

  it('symbol sync reaches exactly the open charts', () => {
    let ws = closeChart(setLayoutId(defaultWorkspace(), '4'), 0);
    ws = applyPatch(setSync(ws, { symbol: true }), { symbol: 'binance:XRPUSDT' });
    expect([1, 2, 3].map((i) => ws.cells[i]!.symbol)).toEqual(Array(3).fill('binance:XRPUSDT'));
    expect(ws.cells[0]!.symbol).toBe('binance:BTCUSDT');
  });

  it('a layout with symbol sync on gives the charts it brings back the same market', () => {
    let ws = setSync(setLayoutId(defaultWorkspace(), '2v'), { symbol: true });
    ws = setLayoutId(applyPatch(ws, { symbol: 'binance:XRPUSDT' }), '4');
    expect(leaves(ws.tree).map((i) => ws.cells[i]!.symbol)).toEqual(
      Array(4).fill('binance:XRPUSDT'),
    );
  });

  it('a new chart does not take the place of a closed one with indicators', () => {
    let ws = setLayoutId(defaultWorkspace(), '3');
    const studies = ws.cells[0]!.studies;
    expect(studies.length).toBeGreaterThan(0);
    ws = applyCellPatch(ws, 1, { studies });
    ws = addChart(closeChart(ws, 1), 0, 'right');
    expect(leaves(ws.tree)).not.toContain(1);
    expect(ws.cells[1]!.studies).toEqual(studies);
  });

  it('rejects broken trees', () => {
    const leaf = { slot: 0 };
    const bad: unknown[] = [
      null,
      5,
      { slot: 8 },
      { slot: 1.5 },
      { dir: 'row', ratio: 0.5, a: leaf, b: leaf },
      { dir: 'x', ratio: 0.5, a: leaf, b: { slot: 1 } },
      { dir: 'row', ratio: 0.5, a: leaf },
    ];
    for (const b of bad) expect(sanitizeTree(b)).toBeNull();
    const t = sanitizeTree({ dir: 'row', ratio: 7, a: leaf, b: { slot: 1 } }) as LayoutTree;
    expect('ratio' in t && t.ratio).toBeLessThan(1);
    expect(stored({ tree: bad[4], cells: [{}] }).tree).toEqual({ slot: 0 });
  });
});
