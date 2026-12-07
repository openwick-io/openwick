import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validatePath } from '@openwick/studio';
import {
  addProjectToStore,
  defaultState,
  loadStudio,
  MAX_PROJECTS,
  projectFromTemplate,
  sanitizeStudio,
} from './store';
import { TEMPLATES } from './templates';

describe('studio store', () => {
  it('garbage gives the default state with the EMA template', () => {
    for (const raw of [null, 5, 'x', {}, { projects: 'no' }, { projects: [{ id: 'a' }] }]) {
      const s = sanitizeStudio(raw);
      expect(s.projects).toHaveLength(1);
      expect(s.projects[0]?.files['main.star']).toContain('ema(');
    }
  });
  it('round trips a valid state', () => {
    const d = defaultState();
    const s = sanitizeStudio(JSON.parse(JSON.stringify(d)));
    expect(s).toEqual(d);
  });
  it('reads an older state with backtest settings and ignores them', () => {
    const d = defaultState();
    const old = { ...d, settings: { feePct: 3 }, optimize: {}, wf: {}, live: true };
    const s = sanitizeStudio(JSON.parse(JSON.stringify(old)));
    expect(Object.keys(s).sort()).toEqual(['activeId', 'projects', 'v']);
    expect(s.projects[0]?.id).toBe(d.projects[0]?.id);
  });
  it('drops bad files, requires main.star and falls back to the first project', () => {
    const base = {
      id: 'p',
      name: 'n',
      files: { 'main.star': 'x', 'Bad Name.star': 'y', 'lib/a.star': 3, '../x.star': 'z' },
    };
    const s = sanitizeStudio({
      projects: [base, { id: 'q', files: { 'lib/a.star': 'x' } }],
      activeId: 'nope',
    });
    expect(s.projects).toHaveLength(1);
    expect(Object.keys(s.projects[0]?.files ?? {})).toEqual(['main.star']);
    expect(s.activeId).toBe('p');
  });
  it('new projects get their own id and a copy of the template files', () => {
    const a = projectFromTemplate('ema-cross');
    const b = projectFromTemplate('ema-cross');
    expect(a.id).not.toBe(b.id);
    a.files['main.star'] = 'changed';
    expect(b.files['main.star']).not.toBe('changed');
  });
});

describe('bundled templates', () => {
  it('are valid projects with main.star', () => {
    expect(TEMPLATES.length).toBeGreaterThanOrEqual(6);
    for (const t of TEMPLATES) {
      expect(t.files['main.star']).toBeTruthy();
      const seen: string[] = [];
      for (const p of Object.keys(t.files)) {
        expect(validatePath(p, seen)).toBeNull();
        seen.push(p);
      }
    }
  });
});

describe('importing a project from outside', () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    const ls = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
      clear: () => m.clear(),
    };
    vi.stubGlobal('window', { localStorage: ls });
    vi.stubGlobal('localStorage', ls);
  });
  afterEach(() => vi.unstubAllGlobals());
  it('adds a sanitized project, makes it active and keeps the others', () => {
    localStorage.clear();
    const before = loadStudio().projects.length;
    expect(
      addProjectToStore('From the marketplace', { 'main.star': 'plot(1)', 'lib/a.star': 'x = 1' }),
    ).toBe(true);
    const s = loadStudio();
    expect(s.projects).toHaveLength(before + 1);
    const p = s.projects.find((x) => x.id === s.activeId);
    expect(p?.name).toBe('From the marketplace');
    expect(Object.keys(p?.files ?? {}).sort()).toEqual(['lib/a.star', 'main.star']);
  });
  it('refuses files without main.star and respects the project limit', () => {
    localStorage.clear();
    expect(addProjectToStore('x', { 'lib/a.star': 'x' })).toBe(false);
    for (let i = loadStudio().projects.length; i < MAX_PROJECTS; i++)
      addProjectToStore(`p${i}`, { 'main.star': 'plot(1)' });
    expect(addProjectToStore('one too many', { 'main.star': 'plot(1)' })).toBe(false);
  });
  it('drops the old link to a published listing (publishing is done on openwick.io)', () => {
    const d = defaultState();
    const old = {
      ...d,
      projects: d.projects.map((p) => ({ ...p, remote: { id: 'scr_1', slug: 'x-1' } })),
    };
    expect(sanitizeStudio(JSON.parse(JSON.stringify(old))).projects[0]).not.toHaveProperty(
      'remote',
    );
  });
});
