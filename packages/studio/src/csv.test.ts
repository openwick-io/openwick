import { describe, expect, it } from 'vitest';
import { previewCsv, parseTime } from './csv';

describe('csv', () => {
  it('parses ms, s and ISO times', () => {
    expect(parseTime('1700000000000')?.unit).toBe('ms');
    expect(parseTime('1700000000')?.unit).toBe('s');
    expect(parseTime('2024-01-01T00:00:00Z')?.unit).toBe('iso');
    expect(parseTime('nonsense')).toBeNull();
  });
  it('reports duplicates and accepts a clean file', () => {
    const ok =
      'time,open,high,low,close,volume\n1700000000000,1,2,1,2,5\n1700003600000,2,3,2,3,5\n';
    const p = previewCsv(ok);
    expect(p.errors).toEqual([]);
    expect(p.ok).toBe(true);
    expect(p.bars.length).toBe(2);
    expect(p.interval).toBe('1h');
    const dup =
      'time,open,high,low,close,volume\n1700000000000,1,2,1,2,5\n1700000000000,2,3,2,3,5\n';
    const d = previewCsv(dup);
    expect(d.ok).toBe(false);
    expect(d.errors.length).toBeGreaterThan(0);
  });
});
