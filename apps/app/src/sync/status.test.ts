import { describe, expect, it } from 'vitest';
import { mostImportant } from '../cloud/status';
import { syncStatus } from './status';
import type { SyncView } from './sync';

const view = (v: Partial<SyncView>): SyncView => ({
  state: 'on',
  working: false,
  pending: false,
  browser: false,
  note: null,
  last: 1,
  owner: null,
  email: '',
  ask: null,
  level: 'chart',
  plan: null,
  copy: true,
  devices: [],
  paperOn: null,
  ...v,
});
const kind = (v: Partial<SyncView>) => syncStatus(view(v), 'signed-in')?.kind;

describe('the state of the cloud', () => {
  it('sync', () => {
    expect(kind({})).toBe('ok');
    expect(kind({ working: true })).toBe('ok'); // only looking for news: the icon stays calm
    expect(kind({ pending: true })).toBe('busy');
    expect(kind({ last: null })).toBe('busy');
    expect(kind({ pending: true, note: 'Openwick is not reachable.' })).toBe('problem');
    expect(kind({ ask: { drawings: 9, layouts: 0, scripts: 0, projects: 0 } })).toBe('problem');
    expect(syncStatus(view({ level: 'none', note: 'x' }), 'signed-in')?.text).toBe(
      'Sync is paused',
    );
    expect(kind({ state: 'allow' })).toBe('problem');
    expect(kind({ state: 'off' })).toBe('off');
    expect(kind({ state: 'plan' })).toBe('off');
    expect(kind({ state: 'off', working: true })).toBe('busy');
    expect(kind({ state: 'hidden' })).toBeUndefined();
    expect(syncStatus(view({ state: 'hidden' }), 'signed-out')?.kind).toBe('off');
    expect(syncStatus(view({ state: 'hidden' }), 'error')?.kind).toBe('problem');
    expect(syncStatus(view({ state: 'hidden' }), 'error', true)?.text).toBe('Offline');
  });
  it('shows the part that needs the user most', () => {
    const s = (k: 'off' | 'ok' | 'busy' | 'problem') => ({ kind: k, text: k });
    expect(mostImportant([null])).toBeNull();
    expect(mostImportant([s('off'), null, s('ok')])?.kind).toBe('ok');
    expect(mostImportant([s('ok'), s('problem'), s('busy')])?.kind).toBe('problem');
  });
});
