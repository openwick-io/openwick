import { describe, expect, it } from 'vitest';
import { History } from './history';

describe('History', () => {
  it('undoes and redoes snapshots in order', () => {
    const h = new History<number>();
    h.push(1); // state went 1 -> 2
    h.push(2); // 2 -> 3
    expect(h.undo(3)).toBe(2);
    expect(h.undo(2)).toBe(1);
    expect(h.undo(1)).toBeNull();
    expect(h.redo(1)).toBe(2);
    expect(h.redo(2)).toBe(3);
    expect(h.redo(3)).toBeNull();
  });
  it('a new change clears redo', () => {
    const h = new History<string>();
    h.push('a');
    expect(h.undo('b')).toBe('a');
    expect(h.canRedo).toBe(true);
    h.push('a');
    expect(h.canRedo).toBe(false);
  });
  it('respects the limit', () => {
    const h = new History<number>(2);
    h.push(1);
    h.push(2);
    h.push(3);
    expect(h.undo(4)).toBe(3);
    expect(h.undo(3)).toBe(2);
    expect(h.undo(2)).toBeNull();
  });
});
