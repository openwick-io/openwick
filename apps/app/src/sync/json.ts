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

/** Edits are never later than this. Without a limit one wrong clock (or somebody else) would win every merge forever. */
export const MAX_TIME = Date.UTC(2100, 0);
export const isTime = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_TIME;

/** Whether something is nested deeper than any real record: walking through it could end the program. */
export function tooDeep(value: unknown, max = 100): boolean {
  let level: unknown[] = [value];
  for (let depth = 0; level.length; depth++) {
    if (depth > max) return true;
    const next: unknown[] = [];
    for (const v of level)
      if (typeof v === 'object' && v !== null)
        for (const x of Array.isArray(v) ? (v as unknown[]) : Object.values(v))
          if (typeof x === 'object' && x !== null) next.push(x);
    level = next;
  }
  return false;
}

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
