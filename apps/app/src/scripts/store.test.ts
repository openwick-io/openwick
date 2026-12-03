import { describe, expect, it } from 'vitest';
import { ScriptStore, sanitizeState, type KeyValue } from './store';
import type { CatalogueEntry } from './types';

const entry = (version = '1.0.0'): CatalogueEntry => ({
  id: 'ema-cross',
  name: 'EMA Cross',
  kind: 'strategy',
  category: 'trend',
  tags: [],
  version,
  author: 'openwick',
  license: 'Apache-2.0',
  description: 'd',
  path: 'scripts/strategies/ema-cross.star',
  sha256: 'a'.repeat(64),
  bytes: 10,
  params: [{ name: 'fast', default: 12, type: 'int' }],
});

function memory(): KeyValue & { data: unknown } {
  const kv = {
    data: undefined as unknown,
    load: () => kv.data,
    save: (v: unknown) => {
      kv.data = JSON.parse(JSON.stringify(v));
    },
  };
  return kv;
}

describe('ScriptStore', () => {
  it('installs, updates and uninstalls, persisting every change', () => {
    const kv = memory();
    const store = new ScriptStore(kv);
    let notified = 0;
    store.subscribe(() => notified++);

    store.install(entry(), 'src v1');
    expect(store.get().installed['ema-cross']?.version).toBe('1.0.0');
    const t = store.get().installed['ema-cross']!.installedAt;

    store.install(entry('1.1.0'), 'src v2'); // update keeps the original install time
    const rec = store.get().installed['ema-cross']!;
    expect([rec.version, rec.source, rec.installedAt]).toEqual(['1.1.0', 'src v2', t]);

    // a fresh store (page reload) sees the same data: offline-capable
    const reloaded = new ScriptStore(kv);
    expect(reloaded.get().installed['ema-cross']?.source).toBe('src v2');

    store.uninstall('ema-cross');
    expect(store.get().installed).toEqual({});
    expect(new ScriptStore(kv).get().installed).toEqual({});
    expect(notified).toBe(3);
  });

  it('saves "My scripts" with header-derived name and kind', () => {
    const store = new ScriptStore(memory());
    const a = store.saveMine({ source: '# name: Mine\n# kind: strategy\nsignal(0, "buy")' });
    expect([a.name, a.kind]).toEqual(['Mine', 'strategy']);
    const b = store.saveMine({ id: a.id, name: 'Renamed', source: 'plot("x", close)' });
    expect(store.get().mine).toHaveLength(1);
    expect([b.name, b.kind]).toEqual(['Renamed', 'indicator']);
    store.deleteMine(a.id);
    expect(store.get().mine).toEqual([]);
  });

  it('ignores corrupt persisted data', () => {
    expect(sanitizeState('garbage')).toEqual({ installed: {}, mine: [] });
    const s = sanitizeState({
      installed: { x: { source: 5 }, y: { source: 'ok', version: '1.0.0', kind: 'strategy' } },
      mine: [{ id: 1 }, { id: 'm', source: 's', name: 'n' }],
    });
    expect(Object.keys(s.installed)).toEqual(['y']);
    expect(s.mine.map((m) => m.id)).toEqual(['m']);
  });
});
