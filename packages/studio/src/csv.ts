// Candle CSV parsing for the Studio's local test data (from the backtest web app, feat/web-v1). Data never leaves the
// browser. Times must strictly increase; gaps are reported, never filled; nothing is reordered or dropped silently.
import type { Bar } from './engine-types';

type Candle = Bar;
export type Gap = { from: number; to: number; missing_bars: number };

export const INTERVAL_MS: Record<string, number> = {
  '1m': 60_000,
  '3m': 180_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '2h': 7_200_000,
  '4h': 14_400_000,
  '6h': 21_600_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
  '1w': 604_800_000,
};
export function intervalFromMs(ms: number): string | null {
  for (const [k, v] of Object.entries(INTERVAL_MS)) if (v === ms) return k;
  return null;
}

export type CsvIssue = { line?: number; message: string };

export type CsvPreview = {
  ok: boolean;
  /** Fatal problems: the file cannot be used. */
  errors: CsvIssue[];
  /** Things to look at; nothing is repaired. */
  warnings: CsvIssue[];
  bars: Candle[];
  rows: number;
  timeUnit: 'ms' | 's' | 'iso' | null;
  interval: string | null;
  intervalMs: number | null;
  first: number | null;
  last: number | null;
  gaps: Gap[];
  zeroVolume: number;
};

const EMPTY: CsvPreview = {
  ok: false,
  errors: [],
  warnings: [],
  bars: [],
  rows: 0,
  timeUnit: null,
  interval: null,
  intervalMs: null,
  first: null,
  last: null,
  gaps: [],
  zeroVolume: 0,
};

const COLS = ['time', 'open', 'high', 'low', 'close', 'volume'];

function splitLine(line: string): string[] {
  return line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
}

/** Parses a time cell. ms > 1e11, seconds otherwise, or ISO-8601 (UTC assumed when no zone is given). */
export function parseTime(cell: string): { ms: number; unit: 'ms' | 's' | 'iso' } | null {
  if (/^-?\d+(\.\d+)?$/.test(cell)) {
    const n = Number(cell);
    if (n >= 1e11) return { ms: Math.round(n), unit: 'ms' };
    if (n >= 1e8) return { ms: Math.round(n * 1000), unit: 's' };
    return null;
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(cell)) {
    const hasZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(cell);
    const iso = cell.includes(' ') ? cell.replace(' ', 'T') : cell;
    const ms = Date.parse(hasZone || !iso.includes('T') ? iso : iso + 'Z');
    return Number.isFinite(ms) ? { ms, unit: 'iso' } : null;
  }
  return null;
}

/**
 * Validates a candle CSV in the browser: columns time,open,high,low,close,volume;
 * strictly increasing times; gaps are reported, never filled; duplicates are errors, never dropped.
 */
export function previewCsv(text: string, maxErrors = 20): CsvPreview {
  const lines = text.split(/\r?\n/);
  while (lines.length && lines[lines.length - 1]!.trim() === '') lines.pop();
  if (lines.length === 0) return { ...EMPTY, errors: [{ message: 'The file is empty.' }] };

  const errors: CsvIssue[] = [];
  const warnings: CsvIssue[] = [];
  let start = 0;
  let idx = [0, 1, 2, 3, 4, 5];
  const first = splitLine(lines[0]!);
  if (first.some((c) => /[a-z]/i.test(c))) {
    const names = first.map((c) => c.toLowerCase());
    const find = (n: string) => names.indexOf(n);
    const found = COLS.map(find);
    if (found.some((i) => i < 0)) {
      const missing = COLS.filter((_, k) => found[k]! < 0);
      return {
        ...EMPTY,
        errors: [
          {
            line: 1,
            message: `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Expected the header time,open,high,low,close,volume.`,
          },
        ],
      };
    }
    idx = found;
    start = 1;
  } else {
    warnings.push({
      line: 1,
      message: 'No header row found; assuming time,open,high,low,close,volume.',
    });
  }

  const bars: Candle[] = [];
  let unit: CsvPreview['timeUnit'] = null;
  let zeroVolume = 0;
  let bad = 0;
  let prev = -Infinity;
  const err = (line: number, message: string) => {
    bad++;
    if (errors.length < maxErrors) errors.push({ line, message });
  };
  for (let i = start; i < lines.length; i++) {
    const raw = lines[i]!;
    if (raw.trim() === '') continue;
    const cells = splitLine(raw);
    const t = parseTime(cells[idx[0]!] ?? '');
    if (!t) {
      err(
        i + 1,
        `Cannot read the time "${cells[idx[0]!] ?? ''}". Use Unix ms, Unix seconds or ISO-8601 UTC.`,
      );
      continue;
    }
    if (unit && unit !== t.unit)
      warnings.push({ line: i + 1, message: 'Time format changes inside the file.' });
    unit ??= t.unit;
    const [o, h, l, c, v] = [1, 2, 3, 4, 5].map((k) => Number(cells[idx[k]!]));
    if (![o, h, l, c, v].every((x) => Number.isFinite(x))) {
      err(i + 1, 'A price or volume cell is not a number.');
      continue;
    }
    if (h! < Math.max(o!, c!, l!) || l! > Math.min(o!, c!, h!)) {
      err(i + 1, 'High/low do not enclose open/close.');
      continue;
    }
    if (t.ms === prev) {
      err(i + 1, 'Duplicate time. Duplicates are never dropped silently; fix the file.');
      continue;
    }
    if (t.ms < prev) {
      err(
        i + 1,
        'Time goes backwards (non-monotonic). Sort the file; it is never reordered silently.',
      );
      continue;
    }
    prev = t.ms;
    if (v === 0) zeroVolume++;
    bars.push({ t: t.ms, o: o!, h: h!, l: l!, c: c!, v: v! });
  }
  if (bad > errors.length)
    errors.push({ message: `${bad - errors.length} more problem rows not listed.` });
  if (bars.length === 0 && errors.length === 0) errors.push({ message: 'No data rows.' });

  const { intervalMs, gaps } = findGaps(bars);
  if (unit === 's')
    warnings.push({ message: 'Times look like Unix seconds; they will be read as seconds.' });
  if (zeroVolume > 0) warnings.push({ message: `${zeroVolume} bars have zero volume.` });
  if (gaps.length) {
    const missing = gaps.reduce((a, g) => a + g.missing_bars, 0);
    warnings.push({
      message: `${gaps.length} gap${gaps.length > 1 ? 's' : ''} with ${missing} missing bars. Gaps are reported and never filled.`,
    });
  }
  return {
    ok: errors.length === 0 && bars.length > 0,
    errors,
    warnings,
    bars,
    rows: bars.length,
    timeUnit: unit,
    interval: intervalMs ? intervalFromMs(intervalMs) : null,
    intervalMs,
    first: bars[0]?.t ?? null,
    last: bars[bars.length - 1]?.t ?? null,
    gaps,
    zeroVolume,
  };
}

/** The bar interval is the most common time delta; a gap is any larger delta. */
export function findGaps(bars: Candle[]): { intervalMs: number | null; gaps: Gap[] } {
  if (bars.length < 2) return { intervalMs: null, gaps: [] };
  const counts = new Map<number, number>();
  for (let i = 1; i < bars.length; i++) {
    const d = bars[i]!.t - bars[i - 1]!.t;
    counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  let best = 0;
  let bestN = -1;
  for (const [d, n] of counts) if (n > bestN || (n === bestN && d < best)) [best, bestN] = [d, n];
  const gaps: Gap[] = [];
  for (let i = 1; i < bars.length; i++) {
    const d = bars[i]!.t - bars[i - 1]!.t;
    if (d > best)
      gaps.push({ from: bars[i - 1]!.t, to: bars[i]!.t, missing_bars: Math.round(d / best) - 1 });
  }
  return { intervalMs: best, gaps };
}

/** Evenly spaced downsample (keeps first and last) for preview charts. */
export function downsample<T>(xs: T[], max: number): T[] {
  if (xs.length <= max) return xs;
  const out: T[] = [];
  for (let i = 0; i < max; i++) out.push(xs[Math.round((i * (xs.length - 1)) / (max - 1))]!);
  return out;
}

/** Aggregates bars into at most `max` candles so highs/lows survive (for the price chart). */
export function aggregateCandles(bars: Candle[], max: number): Candle[] {
  if (bars.length <= max) return bars;
  const k = Math.ceil(bars.length / max);
  const out: Candle[] = [];
  for (let i = 0; i < bars.length; i += k) {
    const s = bars.slice(i, i + k);
    out.push({
      t: s[0]!.t,
      o: s[0]!.o,
      h: Math.max(...s.map((b) => b.h)),
      l: Math.min(...s.map((b) => b.l)),
      c: s[s.length - 1]!.c,
      v: s.reduce((a, b) => a + b.v, 0),
    });
  }
  return out;
}

export const KNOWN_INTERVALS = Object.keys(INTERVAL_MS);

/** Builds a CSV text from candles (used by e2e fixtures and the sample generator). */
export function candlesToCsv(bars: Candle[]): string {
  return (
    'time,open,high,low,close,volume\n' +
    bars.map((b) => `${b.t},${b.o},${b.h},${b.l},${b.c},${b.v}`).join('\n') +
    '\n'
  );
}
