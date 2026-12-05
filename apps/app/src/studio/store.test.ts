import { describe, expect, it } from 'vitest';
import { sanitizeStudio, defaultState } from './store';
import { PATH_RE, projectParams, toDiagnostic, validatePath, sortedPaths } from './project';
import { TEMPLATES } from './templates';

describe('studio store', () => {
  it('garbage gives the default state with the EMA template', () => {
    for (const raw of [null, 5, 'x', {}, { projects: 'no' }, { projects: [{ id: 'a' }] }]) {
      const s = sanitizeStudio(raw);
      expect(s.projects).toHaveLength(1);
      expect(s.projects[0]?.files['main.star']).toContain('ema(');
    }
  });
  it('round trips a valid state and clamps settings', () => {
    const d = defaultState();
    const s = sanitizeStudio(
      JSON.parse(
        JSON.stringify({
          ...d,
          settings: { ...d.settings, feePct: 999, initialCapital: -4, sizeMode: 'bogus' },
          wf: { folds: 99, isPct: 5 },
        }),
      ),
    );
    expect(s.projects[0]?.id).toBe(d.projects[0]?.id);
    expect(s.settings.feePct).toBe(20);
    expect(s.settings.initialCapital).toBe(1);
    expect(s.settings.sizeMode).toBe('percent');
    expect(s.wf).toEqual({ folds: 12, isPct: 10, anchored: false });
  });
  it('drops bad files, requires main.star, keeps valid params only', () => {
    const base = {
      id: 'p',
      name: 'n',
      files: { 'main.star': 'x', 'Bad Name.star': 'y', 'lib/a.star': 3 },
      params: { a: 1, b: { c: 1 }, c: 'ok' },
    };
    const s = sanitizeStudio({
      projects: [base, { id: 'q', files: { 'lib/a.star': 'x' } }],
      activeId: 'nope',
    });
    expect(s.projects).toHaveLength(1);
    expect(Object.keys(s.projects[0]?.files ?? {})).toEqual(['main.star']);
    expect(s.projects[0]?.params).toEqual({ a: 1, c: 'ok' });
    expect(s.activeId).toBe('p');
  });
});

describe('project helpers', () => {
  it('path rules match the engine', () => {
    expect(PATH_RE.test('lib/a_b-1.star')).toBe(true);
    for (const bad of ['A.star', '../x.star', '/x.star', 'a/b/c/d/e.star', 'x.py', 'a b.star'])
      expect(PATH_RE.test(bad)).toBe(false);
    expect(validatePath('main.star', { 'main.star': '' })).toMatch(/exists/);
    expect(validatePath('lib/x.star', { 'main.star': '' })).toBeNull();
  });
  it('projectParams spans files, entry first, first definition wins', () => {
    const p = projectParams({
      'lib/a.star': 'x = param("n", 5)\ny = param("m", 1.5)',
      'main.star': 'n = param("n", 9)',
    });
    expect(p.map((d) => [d.name, d.default])).toEqual([
      ['n', 9],
      ['m', 1.5],
    ]);
    expect(sortedPaths({ 'b.star': '', 'main.star': '', 'a.star': '' })).toEqual([
      'main.star',
      'a.star',
      'b.star',
    ]);
  });
  it('toDiagnostic attributes file, line and column', () => {
    const files = { 'main.star': 'a = 1', 'lib/f.star': 'x = 1\ny = fsat + 1' };
    expect(
      toDiagnostic(
        { message: 'Use of undefined variable `fsat`', line: 2, file: 'lib/f.star' },
        files,
      ),
    ).toMatchObject({ file: 'lib/f.star', line: 2, column: 5, length: 4 });
    expect(toDiagnostic({ message: 'x', line: 99 }, files)).toMatchObject({
      file: 'main.star',
      line: 1,
    });
  });
  it('bundled templates are valid projects with main.star', () => {
    expect(TEMPLATES.length).toBeGreaterThanOrEqual(6);
    for (const t of TEMPLATES) {
      expect(t.files['main.star']).toBeTruthy();
      for (const p of Object.keys(t.files)) expect(PATH_RE.test(p)).toBe(true);
    }
  });
});
