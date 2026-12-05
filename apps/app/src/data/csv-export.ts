import type { Candle } from '@openwick/chart';

const q = (n: number) => String(n);

/** CSV of candles within [from, to] (ms): `time` is ISO-8601 UTC, which this app's importer reads back. */
export function candlesToCsv(
  candles: readonly Candle[],
  range?: { from: number; to: number },
): string {
  const rows = ['time,open,high,low,close,volume'];
  for (const c of candles) {
    if (range && (c.time < range.from || c.time > range.to)) continue;
    rows.push(
      [
        new Date(c.time).toISOString(),
        q(c.open),
        q(c.high),
        q(c.low),
        q(c.close),
        q(c.volume),
      ].join(','),
    );
  }
  return rows.join('\n') + '\n';
}

export function downloadText(name: string, text: string, mime = 'text/csv'): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
