import type { LayoutPreset } from '../state/workspace';
import { tooDeep } from './json';

/** Bigger than any real record; a manipulated one must not fill the memory. */
const MAX_UNPACKED = 8 * 1024 * 1024;

export const canCompress = (): boolean =>
  typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

export async function compress(value: unknown): Promise<Uint8Array> {
  const s = new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
export async function decompress(bytes: Uint8Array, max = MAX_UNPACKED): Promise<unknown> {
  const reader = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'))
    .getReader();
  const text = new TextDecoder();
  let size = 0;
  let out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      const data = JSON.parse(out + text.decode()) as unknown;
      if (tooDeep(data)) throw new Error('record too deep');
      return data;
    }
    size += value.length;
    if (size > max) {
      void reader.cancel();
      throw new Error('record too large');
    }
    out += text.decode(value, { stream: true });
  }
}

/** Requests and answers with contents: length of the header (4 bytes), the header as JSON, then the contents. */
export function pack(header: object, contents: Uint8Array[]): Uint8Array {
  const h = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(4 + h.length + contents.reduce((n, c) => n + c.length, 0));
  new DataView(out.buffer).setUint32(0, h.length);
  out.set(h, 4);
  let at = 4 + h.length;
  for (const c of contents) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
export function unpack<T>(bytes: Uint8Array): { header: T; rest: Uint8Array } {
  const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  if (n > bytes.length - 4) throw new Error('damaged answer');
  return {
    header: JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + n))) as T,
    rest: bytes.subarray(4 + n),
  };
}

type Charts = Pick<LayoutPreset, 'tree' | 'cells' | 'sync'>;
/** Several charts often run the same script: its source is stored once. */
export function packCharts<T extends Charts>(c: T): object {
  const sources: string[] = [];
  const cells = c.cells.map((cell) => ({
    ...cell,
    scripts: cell.scripts.map(({ source, ...s }) => {
      let i = sources.indexOf(source);
      if (i < 0) i = sources.push(source) - 1;
      return { ...s, src: i };
    }),
  }));
  return { ...c, cells, sources };
}
/** The plain form again. The result is as untrusted as the input. */
export function unpackCharts(raw: unknown): unknown {
  const o = raw as { cells?: unknown; sources?: unknown } | null;
  if (typeof o !== 'object' || o === null || !Array.isArray(o.cells)) return null;
  const { sources, cells, ...rest } = o as { sources?: unknown; cells: unknown[] };
  const list = Array.isArray(sources) ? sources : [];
  return {
    ...rest,
    cells: cells.map((cell) => {
      const c = cell as { scripts?: unknown } | null;
      if (typeof c !== 'object' || c === null || !Array.isArray(c.scripts)) return cell;
      const scripts = c.scripts.map((s: unknown) => {
        if (typeof s !== 'object' || s === null) return s;
        const { src, ...x } = s as { src?: unknown };
        return { ...x, source: list[src as number] };
      });
      return { ...c, scripts };
    }),
  };
}
