/** JSON with sorted keys, so that equal data always gives equal text. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x ?? null)).join(',')}]`;
  if (typeof v === 'object' && v !== null) {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o).filter((k) => o[k] !== undefined);
    return `{${keys
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}
export const same = (a: unknown, b: unknown): boolean => a === b || canonical(a) === canonical(b);

/** The same content. When it was saved does not count. */
export const sameItem = (a: object | undefined, b: object | undefined): boolean =>
  a === b || (!!a && !!b && same(plain(a), plain(b)));
const plain = (x: object) => ({ ...x, updatedAt: 0, installedAt: 0 });

/** Short name made from the content, the same on every device. Not for security. */
export function nameFrom(...parts: unknown[]): string {
  const text = canonical(parts);
  let out = '';
  for (let seed = 1; seed <= 2; seed++) {
    let a = 0xdeadbeef ^ seed;
    let b = 0x41c6ce57 ^ seed;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    out += (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, '0');
  }
  return out;
}
