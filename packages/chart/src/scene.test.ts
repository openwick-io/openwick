import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Chart } from './chart';
import type { Renderer, Scene } from './renderer';
import type { Candle, StudySpec } from './types';

/** What the chart hands to its renderer, for charts of every kind. Nothing here is drawn. */

const MIN = 60_000;
const T0 = Date.UTC(2026, 0, 5, 12);
const N = 60;
const candles: Candle[] = Array.from({ length: N }, (_, i) => {
  const open = 100 + 10 * Math.sin(i / 7);
  const close = 100 + 10 * Math.sin((i + 1) / 7);
  return {
    time: T0 + i * MIN,
    open,
    close,
    high: Math.max(open, close) + 1,
    low: Math.min(open, close) - 1,
    volume: 50 + (i % 9) * 10,
  };
});
const at = (i: number) => T0 + i * MIN;

let frame: (() => void) | null = null;
let clock = 0;

function setup(width = 900, height = 600) {
  const scenes: { full: boolean; scene: Scene }[] = [];
  const on = new Map<string, (e: unknown) => void>();
  const container = {
    clientWidth: width,
    clientHeight: height,
    style: {},
    tabIndex: -1,
    addEventListener: (name: string, fn: (e: unknown) => void) => on.set(name, fn),
    removeEventListener: () => undefined,
    setPointerCapture: () => undefined,
    releasePointerCapture: () => undefined,
    hasPointerCapture: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
  };
  const renderer: Renderer = {
    resize: () => undefined,
    render: (scene) => scenes.push({ full: true, scene }),
    renderOverlay: (scene) => scenes.push({ full: false, scene }),
    measureText: (s) => s.length * 6.5,
    destroy: () => undefined,
  };
  const chart = new Chart(container as unknown as HTMLElement, { renderer });
  const pointer = (name: string, x: number, y: number, pointerType = 'mouse') =>
    on.get(name)?.({
      clientX: x,
      clientY: y,
      pointerId: 1,
      button: 0,
      pointerType,
      preventDefault: () => undefined,
    });
  const next = () => {
    const f = frame;
    frame = null;
    f?.();
    return scenes[scenes.length - 1] as { full: boolean; scene: Scene };
  };
  return { chart, pointer, next };
}

/** Short enough to read, and without the input it was made from. */
function seen({ full, scene }: { full: boolean; scene: Scene }) {
  const { candles: shown, theme, panes, ...rest } = scene;
  const out = {
    full,
    ...rest,
    theme: theme.background,
    lastBar: shown[shown.length - 1],
    panes: panes.map((p) => ({ ...p, studies: p.studies.map((s) => s.id) })),
  };
  return JSON.stringify(
    out,
    (_, v: unknown) => (typeof v === 'number' ? Number(v.toFixed(6)) : v),
    1,
  );
}

const line = (f: (i: number) => number) => candles.map((_, i) => f(i));
const studies: StudySpec[] = [
  {
    id: 'ma',
    title: 'MA',
    pane: 'price',
    visible: true,
    plots: [
      { key: 'ma', label: 'ma', kind: 'line', color: '#ff0', values: line((i) => 90 + i / 2) },
    ],
  },
  {
    id: 'rsi',
    title: 'RSI',
    pane: 'own',
    visible: true,
    range: { min: 0, max: 100 },
    precision: 1,
    plots: [{ key: 'r', label: 'r', kind: 'line', color: '#0ff', values: line((i) => 30 + i) }],
  },
  {
    id: 'osc',
    title: 'Osc',
    pane: 'own',
    visible: true,
    hlines: [{ value: 7, color: '#888' }],
    plots: [
      { key: 'h', label: 'h', kind: 'histogram', color: '#f0f', values: line((i) => 1 + (i % 5)) },
    ],
  },
  {
    id: 'vol',
    title: 'Vol',
    pane: 'own',
    visible: true,
    precision: 'volume',
    plots: [
      { key: 'v', label: 'v', kind: 'line', color: '#fff', values: line((i) => 1e6 + i * 1e4) },
    ],
  },
];

beforeEach(() => {
  vi.useFakeTimers({ now: at(N - 1) + 20_000 });
  frame = null;
  clock = 0;
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => {
    frame = fn;
    return ++clock;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {
    frame = null;
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each(['linear', 'log', 'percent'] as const)('plain chart, %s', (mode) => {
  const { chart, next } = setup();
  chart.setData(candles, MIN);
  chart.setScaleMode(mode);
  expect(seen(next())).toMatchSnapshot();
});

it('no candles', () => {
  const { chart, next } = setup();
  chart.setData([], MIN);
  expect(seen(next())).toMatchSnapshot();
});

it('Heikin-Ashi without volume, scaled by hand', () => {
  const { chart, next } = setup();
  chart.setData(candles, MIN);
  chart.setChartType('heikin-ashi');
  chart.setVolumeVisible(false);
  next();
  chart.setAutoScale(false);
  chart.setVisibleTimeRange({ from: at(10), to: at(30) });
  expect(seen(next())).toMatchSnapshot();
});

it('studies on the price and in their own panes', () => {
  const { chart, next } = setup();
  chart.setData(candles, MIN);
  chart.setChartType('line');
  chart.setStudies(studies);
  expect(seen(next())).toMatchSnapshot();
});

it('markers, price lines and trades', () => {
  const { chart, next } = setup();
  chart.setData(candles, MIN);
  chart.setMarkers([
    { id: 'a', time: at(20), side: 'buy', price: 101, stop: 95, target: 110 },
    { id: 'b', time: at(20), side: 'buy', price: 101.5 },
    { id: 'c', time: at(30), side: 'sell', price: 96 },
    { id: 'd', time: at(30), side: 'close', price: 97 },
    { id: 'late', time: at(500), side: 'buy', price: 100 },
  ]);
  chart.setOverlayLines([
    { id: 'o', price: 104, color: '#fa0', icon: 'bell' },
    { id: 'far', price: 500, color: '#fa0' },
  ]);
  chart.setTradeLines([
    { id: 't', price: 102, color: '#0a0', chips: [{ text: 'Long 1' }, { text: '×', action: 'x' }] },
    { id: 'q', price: 98, color: '#a00', quiet: true, chips: [{ text: 'Sell 1' }] },
  ]);
  expect(seen(next())).toMatchSnapshot();
});

it('drawings: selected, hidden, and one being drawn by finger', () => {
  const { chart, pointer, next } = setup();
  chart.setData(candles, MIN);
  const trend = (id: string, hidden?: boolean) => ({
    id,
    type: 'trend' as const,
    color: '#5d9cff',
    hidden,
    points: [
      { time: at(10), price: 95 },
      { time: at(40), price: 105 },
    ],
  });
  chart.setDrawings([trend('one'), trend('two', true)]);
  chart.select('one');
  expect(seen(next())).toMatchSnapshot('selected');
  chart.setTool('rect');
  pointer('pointerdown', 200, 200, 'touch');
  pointer('pointerup', 200, 200, 'touch');
  expect(seen(next()).replace(/"id": "d[^"]*"/g, '"id": "new"')).toMatchSnapshot('being drawn');
});

it('the crosshair is added to the scene that is there already', () => {
  const { chart, pointer, next } = setup();
  chart.setData(candles, MIN);
  chart.setStudies(studies);
  const first = next();
  pointer('pointermove', 300, 150);
  const second = next();
  expect(second.full).toBe(false);
  expect(second.scene).toBe(first.scene);
  expect({
    crosshair: second.scene.crosshair,
    tags: second.scene.panes.map((p) => p.crosshairTag),
  }).toMatchSnapshot('price pane');
  pointer('pointermove', 300, 400);
  expect(next().scene.panes.map((p) => p.crosshairTag)).toMatchSnapshot('study pane');
});

it('another market is in view after its scale was set by hand', () => {
  const { chart, next } = setup();
  const far = candles.map((c) => ({
    ...c,
    open: c.open / 500,
    high: c.high / 500,
    low: c.low / 500,
    close: c.close / 500,
  }));
  chart.setData(candles, MIN);
  chart.setStudies(studies);
  next();
  chart.setAutoScale(false);
  chart.setAutoScale(false, 'osc');
  chart.resetScales();
  chart.setData(far, MIN);
  const shown = seen(next());
  const fresh = setup();
  fresh.chart.setData(far, MIN);
  fresh.chart.setStudies(studies);
  expect(shown).toEqual(seen(fresh.next()));
});

it('a compared market starts where the chart does and moves with the window', () => {
  const { chart, next } = setup();
  chart.setData(candles, MIN);
  chart.setScaleMode('percent');
  // Twice the price at every second of the 60 bars, nothing before bar 20.
  const values = candles.map((c, i) => (i < 20 ? NaN : c.close * 2 * (i < 40 ? 1 : 1.5)));
  chart.setCompares([{ id: 'x', color: '#123456', visible: true, values }]);
  const line = () => {
    const { scene } = next();
    const pane = scene.panes[0]!;
    const plot = pane.studies.find((s) => s.id === 'x')!.plots[0]!;
    const first = scene.visible.start;
    return { scene, pane, plot, first, main: candles[first]!.close };
  };
  chart.setVisibleTimeRange({ from: at(30), to: at(60) });
  const a = line();
  expect(a.plot.values[a.first]).toBeCloseTo(a.main);
  // 1.5 times as high as the chart's own price at the end: it must be inside of the scale.
  expect(a.plot.values[59]).toBeCloseTo(candles[59]!.close * 1.5);
  expect(a.pane.yScale.toPx(a.plot.values[59]!)).toBeGreaterThan(a.pane.rect.y);
  const tag = a.pane.tags.find((t) => t.bg === '#123456')!;
  expect(tag.text).toBe(`+${(((candles[59]!.close * 1.5) / a.main - 1) * 100).toFixed(2)}%`);
  chart.setVisibleTimeRange({ from: at(45), to: at(60) });
  const b = line();
  expect(b.plot.values[b.first]).toBeCloseTo(b.main);
  chart.setScaleMode('linear');
  expect(line().pane.tags.find((t) => t.bg === '#123456')!.text).toBe(
    (candles[59]!.close * 3).toFixed(2),
  );
  chart.setCompares([{ id: 'x', color: '#123456', visible: false, values }]);
  expect(next().scene.panes[0]!.studies).toEqual([]);
});

it('the volume profile counts the real candles on screen, and again after a change', () => {
  const { chart, next } = setup();
  chart.setData(candles, MIN);
  chart.setChartType('heikin-ashi');
  const profile = { rows: 10, share: 0.7, width: 0.3 };
  chart.setStudies([{ id: 'vp', title: '', pane: 'price', visible: true, plots: [], profile }]);
  const sum = () => {
    const { scene } = next();
    const { data } = scene.panes[0]!.profiles![0]!;
    const total = [...data.up, ...data.down].reduce((x, y) => x + y, 0);
    const shown = chart.getCandles().slice(scene.visible.start, scene.visible.end);
    expect(total).toBeCloseTo(shown.reduce((x, c) => x + c.volume, 0));
    return total;
  };
  chart.setVisibleTimeRange({ from: at(30), to: at(61) });
  const before = sum();
  chart.update({ ...candles[59]!, volume: 1000 });
  expect(sum()).toBeGreaterThan(before);
});
