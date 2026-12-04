import { describe, expect, it } from 'vitest';
import {
  ChecksumError,
  DEFAULT_LIBRARY_URL,
  fetchScriptSource,
  isNewerVersion,
  loadCatalogue,
  normalizeBase,
  parseIndex,
  resolveLibraryUrl,
  sha256Hex,
  type Catalogue,
} from './catalogue';
import type { LibrarySnapshot } from './types';

const enc = (s: string) => new TextEncoder().encode(s);
const SRC = '# name: Demo\nplot("c", close)\n';

async function makeIndex(source = SRC, extra: object = {}) {
  return {
    format: 1,
    scripts: [
      {
        id: 'demo',
        name: 'Demo',
        kind: 'indicator',
        category: 'trend',
        tags: ['a'],
        version: '1.0.0',
        author: 'me',
        license: 'MIT',
        description: 'd',
        path: 'scripts/indicators/demo.star',
        sha256: await sha256Hex(enc(source)),
        bytes: source.length,
        params: [{ name: 'length', default: 14, type: 'int' }],
        ...extra,
      },
    ],
  };
}

const jsonRes = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

async function snapshot(): Promise<LibrarySnapshot> {
  return { index: parseIndex(await makeIndex()), sources: { demo: SRC }, commit: 'abc1234' };
}

describe('loadCatalogue', () => {
  it('uses the live catalogue when reachable', async () => {
    const urls: string[] = [];
    const cat = await loadCatalogue({
      baseUrl: 'https://lib.test/x/',
      fetchImpl: (async (u: RequestInfo | URL) => {
        urls.push(String(u));
        return jsonRes(await makeIndex());
      }) as typeof fetch,
      loadSnapshot: () => Promise.reject(new Error('snapshot must not load')),
    });
    expect(cat.source).toBe('live');
    expect(urls).toEqual(['https://lib.test/x/index.json']);
    expect(cat.index.scripts[0]?.id).toBe('demo');
  });

  it('falls back to the snapshot on network failure', async () => {
    const cat = await loadCatalogue({
      baseUrl: 'https://lib.test',
      fetchImpl: (() => Promise.reject(new TypeError('Failed to fetch'))) as typeof fetch,
      loadSnapshot: snapshot,
    });
    expect(cat.source).toBe('snapshot');
    expect(cat.reason).toContain('Failed to fetch');
  });

  it('falls back after the timeout', async () => {
    const t0 = Date.now();
    const cat = await loadCatalogue({
      baseUrl: 'https://lib.test',
      timeoutMs: 30,
      fetchImpl: ((_u: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_res, rej) => {
          init?.signal?.addEventListener('abort', () =>
            rej(Object.assign(new Error('aborted'), { name: 'AbortError' })),
          );
        })) as typeof fetch,
      loadSnapshot: snapshot,
    });
    expect(cat.source).toBe('snapshot');
    expect(cat.reason).toBe('timed out');
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('falls back on HTTP errors and malformed indexes', async () => {
    for (const res of [
      new Response('nope', { status: 404 }),
      jsonRes({ format: 2, scripts: [] }),
    ]) {
      const cat = await loadCatalogue({
        baseUrl: 'https://lib.test',
        fetchImpl: (async () => res.clone()) as typeof fetch,
        loadSnapshot: snapshot,
      });
      expect(cat.source).toBe('snapshot');
    }
  });
});

describe('parseIndex', () => {
  it('drops entries with bad ids, paths, kinds or checksums', async () => {
    const good = (await makeIndex()).scripts[0] as object;
    const idx = parseIndex({
      format: 1,
      scripts: [
        good,
        { ...good, id: '../evil' },
        { ...good, id: 'b', path: '../../etc/passwd' },
        { ...good, id: 'c', path: 'scripts/x/y.js' },
        { ...good, id: 'd', kind: 'virus' },
        { ...good, id: 'e', sha256: 'zz' },
        { ...good }, // duplicate id
        'junk',
      ],
    });
    expect(idx.scripts.map((s) => s.id)).toEqual(['demo']);
  });
});

describe('fetchScriptSource', () => {
  const live = async (): Promise<Catalogue> => ({
    source: 'live',
    baseUrl: 'https://lib.test',
    index: parseIndex(await makeIndex()),
    snapshot: null,
  });

  it('returns a script whose sha256 matches', async () => {
    const cat = await live();
    const src = await fetchScriptSource(cat, cat.index.scripts[0]!, (async (
      u: RequestInfo | URL,
    ) => {
      expect(String(u)).toBe('https://lib.test/scripts/indicators/demo.star');
      return new Response(SRC);
    }) as typeof fetch);
    expect(src).toBe(SRC);
  });

  it('rejects a script whose sha256 does not match', async () => {
    const cat = await live();
    await expect(
      fetchScriptSource(
        cat,
        cat.index.scripts[0]!,
        (async () => new Response(SRC + '# tampered\n')) as typeof fetch,
      ),
    ).rejects.toBeInstanceOf(ChecksumError);
  });

  it('verifies snapshot sources too', async () => {
    const snap = await snapshot();
    const cat: Catalogue = { source: 'snapshot', baseUrl: 'x', index: snap.index, snapshot: snap };
    expect(await fetchScriptSource(cat, snap.index.scripts[0]!)).toBe(SRC);
    const bad: Catalogue = { ...cat, snapshot: { ...snap, sources: { demo: 'tampered' } } };
    await expect(fetchScriptSource(bad, snap.index.scripts[0]!)).rejects.toBeInstanceOf(
      ChecksumError,
    );
  });
});

describe('helpers', () => {
  it('resolves the library URL: ?library= > setting > default', () => {
    expect(resolveLibraryUrl('', null)).toBe(DEFAULT_LIBRARY_URL);
    expect(resolveLibraryUrl('', 'https://a.test/lib/')).toBe('https://a.test/lib');
    expect(resolveLibraryUrl('?library=http://localhost:9/index.json', 'https://a.test')).toBe(
      'http://localhost:9',
    );
    expect(normalizeBase(' https://x.test/index.json ')).toBe('https://x.test');
  });

  it('compares versions', () => {
    expect(isNewerVersion('1.1.0', '1.0.9')).toBe(true);
    expect(isNewerVersion('1.0.0', '1.0.0')).toBe(false);
    expect(isNewerVersion('1.0', '1.0.1')).toBe(false);
    expect(isNewerVersion('2.0.0', '10.0.0')).toBe(false);
  });
});
