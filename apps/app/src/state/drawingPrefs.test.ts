import { describe, expect, it } from 'vitest';
import { sanitizePrefs, sanitizeStyle } from './drawingPrefs';

describe('drawing prefs', () => {
  it('migrates the legacy magnet flag', () => {
    expect(sanitizePrefs(null, false).magnetMode).toBe('off');
    expect(sanitizePrefs(null, true).magnetMode).toBe('strong');
    expect(sanitizePrefs({ magnetMode: 'weak' }, true).magnetMode).toBe('weak');
    expect(sanitizePrefs({ magnetMode: 'bogus' }, false).magnetMode).toBe('off');
  });

  it('drops invalid favourites, templates and styles', () => {
    const p = sanitizePrefs({
      favourites: ['trend', 'nope', 'trend', 5],
      templates: [
        { id: 'a', name: 'Mine', type: 'fib', style: { color: '#fff', width: 3, evil: 1 } },
        { id: 'b', name: 'Bad', type: 'unknown', style: {} },
        'x',
      ],
      defaults: { rect: { fillAlpha: 0.4, color: 'red' }, zzz: { width: 2 } },
    });
    expect(p.favourites).toEqual(['trend']);
    expect(p.templates).toHaveLength(1);
    expect(p.templates[0]?.style).toEqual({ color: '#fff', width: 3 });
    expect(p.defaults).toEqual({ rect: { fillAlpha: 0.4 } });
  });

  it('bounds numeric style values', () => {
    expect(sanitizeStyle({ width: 99, fillAlpha: 2, fontSize: 1 })).toEqual({});
  });
});
