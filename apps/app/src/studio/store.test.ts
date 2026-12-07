import { describe, expect, it } from 'vitest';
import { validatePath } from '@openwick/studio';
import { defaultState, projectFromTemplate, sanitizeStudio } from './store';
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
