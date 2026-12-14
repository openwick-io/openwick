/** Colour maths for themes. Only the syntaxes a theme file may use are understood. */

/** Red, green, blue in 0..255 and alpha in 0..1. */
export type Rgba = readonly [number, number, number, number];

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNC =
  /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*(0|1|0?\.\d{1,4}|1\.0{1,4})\s*)?\)$/i;

/** `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb(r, g, b)` or `rgba(r, g, b, a)`; anything else is null. */
export function parseColor(input: string): Rgba | null {
  const s = input.trim();
  const hex = HEX.exec(s);
  if (hex) {
    let h = hex[1] as string;
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), h.length === 8 ? round(n(6) / 255) : 1];
  }
  const fn = FUNC.exec(s);
  if (fn) {
    const [r, g, b] = [Number(fn[1]), Number(fn[2]), Number(fn[3])];
    if (r > 255 || g > 255 || b > 255) return null;
    return [r, g, b, fn[4] === undefined ? 1 : Number(fn[4])];
  }
  return null;
}

function round(a: number): number {
  return Math.round(a * 1000) / 1000;
}

/** `#rrggbb` when opaque, `rgba(r,g,b,a)` otherwise. */
export function formatColor([r, g, b, a]: Rgba): string {
  if (a >= 1) return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
  return `rgba(${r},${g},${b},${round(a)})`;
}

/** Linear blend from `a` (t = 0) to `b` (t = 1). */
export function mix(a: Rgba, b: Rgba, t: number): Rgba {
  const ch = (i: 0 | 1 | 2) => Math.round(a[i] + (b[i] - a[i]) * t);
  return [ch(0), ch(1), ch(2), round(a[3] + (b[3] - a[3]) * t)];
}

/** The colour with its alpha multiplied by `a`. */
export function fade(c: Rgba, a: number): Rgba {
  return [c[0], c[1], c[2], round(c[3] * a)];
}

/** `fg` painted over an opaque `bg`. */
export function over(fg: Rgba, bg: Rgba): Rgba {
  const ch = (i: 0 | 1 | 2) => Math.round(fg[i] * fg[3] + bg[i] * (1 - fg[3]));
  return [ch(0), ch(1), ch(2), 1];
}

function luminance(c: Rgba): number {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
}

/** WCAG contrast ratio (1..21) of two opaque colours. */
export function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
