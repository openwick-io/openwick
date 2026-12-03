/** Number of decimals to show for a price of this magnitude (crypto spans 1e-8 .. 1e5). */
export function pricePrecision(price: number): number {
  const p = Math.abs(price);
  if (!Number.isFinite(p) || p === 0) return 2;
  if (p >= 1000) return 2;
  if (p >= 1) return p >= 100 ? 2 : p >= 10 ? 3 : 4;
  // keep ~4 significant digits for sub-unit prices
  return Math.min(10, Math.max(4, -Math.floor(Math.log10(p)) + 3));
}

/** Compact number: 1234 → 1.23K, 5_600_000 → 5.6M. */
export function formatCompact(v: number): string {
  if (!Number.isFinite(v)) return '';
  const a = Math.abs(v);
  const units: [number, string][] = [
    [1e12, 'T'],
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ];
  for (const [n, u] of units) {
    if (a >= n) {
      const x = v / n;
      return `${Number(x.toFixed(Math.abs(x) >= 100 ? 1 : 2))}${u}`;
    }
  }
  return Number(v.toFixed(a >= 100 ? 0 : 2)).toString();
}

/** Format a value with a precision spec: fixed decimals or compact volume style. */
export function formatValue(v: number, precision: number | 'volume'): string {
  if (!Number.isFinite(v)) return '—';
  if (precision === 'volume') return formatCompact(v);
  return v.toLocaleString('en-US', {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
}

/** `mm:ss` or `hh:mm:ss` countdown until the bar closes. */
export function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  if (h > 0) return h >= 24 ? `${Math.floor(h / 24)}d ${p(h % 24)}h` : `${p(h)}:${p(m)}:${p(sec)}`;
  return `${p(m)}:${p(sec)}`;
}
