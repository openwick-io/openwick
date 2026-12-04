/**
 * Vectorised series helpers. Every function returns a Float64Array with the same length as its
 * input; values are NaN until the indicator is warm. Inputs may contain leading NaN values (e.g.
 * the output of another indicator); calculations start at the first finite value.
 */
export type Num = ArrayLike<number>;

function nanArray(n: number): Float64Array {
  return new Float64Array(n).fill(NaN);
}

function firstFinite(src: Num): number {
  for (let i = 0; i < src.length; i++) if (Number.isFinite(src[i] as number)) return i;
  return src.length;
}

/** Simple moving average (rolling sum; NaN inside the window yields NaN). */
export function sma(src: Num, len: number): Float64Array {
  const n = src.length;
  const out = nanArray(n);
  len = Math.max(1, Math.floor(len));
  let sum = 0;
  let valid = 0;
  for (let i = 0; i < n; i++) {
    const v = src[i] as number;
    if (Number.isFinite(v)) {
      sum += v;
      valid++;
    }
    if (i >= len) {
      const old = src[i - len] as number;
      if (Number.isFinite(old)) {
        sum -= old;
        valid--;
      }
    }
    if (i >= len - 1 && valid === len) out[i] = sum / len;
  }
  return out;
}

/** Exponential smoothing with factor `alpha`, seeded with the SMA of the first `len` values. */
function smoothed(src: Num, len: number, alpha: number): Float64Array {
  const n = src.length;
  const out = nanArray(n);
  len = Math.max(1, Math.floor(len));
  const start = firstFinite(src);
  if (start + len > n) return out;
  let sum = 0;
  for (let i = start; i < start + len; i++) sum += src[i] as number;
  let prev = sum / len;
  out[start + len - 1] = prev;
  for (let i = start + len; i < n; i++) {
    const v = src[i] as number;
    if (Number.isFinite(v)) prev = alpha * v + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

/** Exponential moving average, alpha = 2 / (len + 1). */
export function ema(src: Num, len: number): Float64Array {
  const l = Math.max(1, Math.floor(len));
  return smoothed(src, l, 2 / (l + 1));
}

/** Wilder's moving average (RMA), alpha = 1 / len. */
export function rma(src: Num, len: number): Float64Array {
  const l = Math.max(1, Math.floor(len));
  return smoothed(src, l, 1 / l);
}

/** Linearly weighted moving average (newest bar has weight `len`). */
export function wma(src: Num, len: number): Float64Array {
  const n = src.length;
  const out = nanArray(n);
  len = Math.max(1, Math.floor(len));
  const denom = (len * (len + 1)) / 2;
  for (let i = len - 1; i < n; i++) {
    let s = 0;
    let ok = true;
    for (let j = 0; j < len; j++) {
      const v = src[i - j] as number;
      if (!Number.isFinite(v)) {
        ok = false;
        break;
      }
      s += v * (len - j);
    }
    if (ok) out[i] = s / denom;
  }
  return out;
}

/** Rolling population standard deviation (as Pine's `ta.stdev`). */
export function stdev(src: Num, len: number): Float64Array {
  const n = src.length;
  const out = nanArray(n);
  len = Math.max(1, Math.floor(len));
  const mean = sma(src, len);
  for (let i = len - 1; i < n; i++) {
    const m = mean[i] as number;
    if (!Number.isFinite(m)) continue;
    let s = 0;
    for (let j = 0; j < len; j++) {
      const d = (src[i - j] as number) - m;
      s += d * d;
    }
    out[i] = Math.sqrt(s / len);
  }
  return out;
}

export function bollinger(
  src: Num,
  len: number,
  mult: number,
): { upper: Float64Array; middle: Float64Array; lower: Float64Array } {
  const middle = sma(src, len);
  const sd = stdev(src, len);
  const n = src.length;
  const upper = nanArray(n);
  const lower = nanArray(n);
  for (let i = 0; i < n; i++) {
    const m = middle[i] as number;
    const d = (sd[i] as number) * mult;
    upper[i] = m + d;
    lower[i] = m - d;
  }
  return { upper, middle, lower };
}

/** Relative strength index using Wilder smoothing. 100 when there are no losses. */
export function rsi(src: Num, len: number): Float64Array {
  const n = src.length;
  const out = nanArray(n);
  const gain = nanArray(n);
  const loss = nanArray(n);
  for (let i = 1; i < n; i++) {
    const a = src[i - 1] as number;
    const b = src[i] as number;
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const d = b - a;
    gain[i] = d > 0 ? d : 0;
    loss[i] = d < 0 ? -d : 0;
  }
  const ag = rma(gain, len);
  const al = rma(loss, len);
  for (let i = 0; i < n; i++) {
    const g = ag[i] as number;
    const l = al[i] as number;
    if (!Number.isFinite(g) || !Number.isFinite(l)) continue;
    out[i] = l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l);
  }
  return out;
}

export function macd(
  src: Num,
  fast: number,
  slow: number,
  signal: number,
): { macd: Float64Array; signal: Float64Array; hist: Float64Array } {
  const f = ema(src, fast);
  const s = ema(src, slow);
  const n = src.length;
  const line = nanArray(n);
  for (let i = 0; i < n; i++) line[i] = (f[i] as number) - (s[i] as number);
  const sig = ema(line, signal);
  const hist = nanArray(n);
  for (let i = 0; i < n; i++) hist[i] = (line[i] as number) - (sig[i] as number);
  return { macd: line, signal: sig, hist };
}

/** True range. The first bar uses high - low. */
export function trueRange(high: Num, low: Num, close: Num): Float64Array {
  const n = high.length;
  const out = nanArray(n);
  for (let i = 0; i < n; i++) {
    const h = high[i] as number;
    const l = low[i] as number;
    if (i === 0) {
      out[i] = h - l;
      continue;
    }
    const pc = close[i - 1] as number;
    out[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  return out;
}

export function atr(high: Num, low: Num, close: Num, len: number): Float64Array {
  return rma(trueRange(high, low, close), len);
}

export function stochastic(
  high: Num,
  low: Num,
  close: Num,
  kLen: number,
  kSmooth: number,
  dLen: number,
): { k: Float64Array; d: Float64Array } {
  const n = close.length;
  kLen = Math.max(1, Math.floor(kLen));
  const raw = nanArray(n);
  for (let i = kLen - 1; i < n; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - kLen + 1; j <= i; j++) {
      const h = high[j] as number;
      const l = low[j] as number;
      if (h > hh) hh = h;
      if (l < ll) ll = l;
    }
    const range = hh - ll;
    raw[i] = range === 0 ? 50 : (100 * ((close[i] as number) - ll)) / range;
  }
  const k = sma(raw, kSmooth);
  const d = sma(k, dLen);
  return { k, d };
}

/** On-balance volume, starting at 0 on the first bar. */
export function obv(close: Num, volume: Num): Float64Array {
  const n = close.length;
  const out = nanArray(n);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      const c = close[i] as number;
      const p = close[i - 1] as number;
      if (c > p) acc += volume[i] as number;
      else if (c < p) acc -= volume[i] as number;
    }
    out[i] = acc;
  }
  return out;
}

/** Volume-weighted average price of hlc3, reset whenever `floor(time / anchorMs)` changes (UTC). */
export function vwap(
  time: Num,
  high: Num,
  low: Num,
  close: Num,
  volume: Num,
  anchorMs = 86_400_000,
): Float64Array {
  const n = close.length;
  const out = nanArray(n);
  let period = NaN;
  let pv = 0;
  let vol = 0;
  for (let i = 0; i < n; i++) {
    const p = Math.floor((time[i] as number) / anchorMs);
    if (p !== period) {
      period = p;
      pv = 0;
      vol = 0;
    }
    const tp = ((high[i] as number) + (low[i] as number) + (close[i] as number)) / 3;
    const v = volume[i] as number;
    pv += tp * v;
    vol += v;
    out[i] = vol > 0 ? pv / vol : tp;
  }
  return out;
}
