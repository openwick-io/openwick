import { describe, expect, it } from 'vitest';
import {
  applyCellPatch,
  applyPatch,
  deletePreset,
  focusCell,
  loadPreset,
  renamePreset,
  savePreset,
  setLayoutId,
  setSync,
} from './layouts';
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
    expect(ws.layoutId).toBe('1');
    expect(ws.focused).toBe(0);
    expect(ws.cells).toHaveLength(4);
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
    expect(back.layoutId).toBe('4');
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
    expect(ws.layoutId).toBe('1');
    expect(ws.focused).toBe(0);
    expect(ws.splits.col).toBeLessThanOrEqual(0.85);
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
    expect(ws.layoutId).toBe('4');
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
    expect(ws.presets[0]).toMatchObject({ id: 'p1', layoutId: '3' });
  });
  it('ignores empty names and survives sanitize', () => {
    expect(savePreset(defaultWorkspace(), '  ').presets).toEqual([]);
    const ws = savePreset(setLayoutId(defaultWorkspace(), '2h'), 'X', 'p1');
    expect(sanitizeWorkspace(JSON.parse(JSON.stringify(ws))).presets[0]).toMatchObject({
      name: 'X',
      layoutId: '2h',
    });
  });
});
