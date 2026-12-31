import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadStudio, saveStudio, setLiveStudio } from '../studio/store';
import { listProjects, readProject, selectProject, writeProject } from './studio';

const data = new Map<string, string>();
let full = false;
vi.stubGlobal('window', {
  localStorage: {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new Error('quota');
      data.set(k, v);
    },
    removeItem: (k: string) => data.delete(k),
  },
});

const user = (id: string, updatedAt = 5) => ({
  id,
  name: `User ${id}`,
  files: { 'main.star': 'a = 1\nb = 2\n', 'lib/x.star': 'x = 1\n' },
  updatedAt,
});
beforeEach(() => {
  data.clear();
  full = false;
  saveStudio({ v: 1, projects: [user('u1')], activeId: 'u1' });
});

describe('Studio projects for agents', () => {
  it('makes a project without taking the user away from theirs', () => {
    const p = writeProject({
      name: 'New',
      files: { 'main.star': 'load("lib/a.star", "f")', 'lib/a.star': 'def f():\n    pass' },
    });
    expect(p.files).toEqual(['lib/a.star', 'main.star']);
    expect(loadStudio().activeId).toBe('u1');
    expect(listProjects().projects.map((x) => [x.name, x.made_by_agent])).toEqual([
      ['User u1', false],
      ['New', true],
    ]);
    selectProject({ id: p.id });
    expect('studio:' + loadStudio().activeId).toBe(p.id);
    expect(writeProject({ name: 'T', template: 'trend-filter' }).files).toHaveLength(3);
  });

  it('keeps one copy of what the user wrote', () => {
    const id = 'studio:u1';
    const a = writeProject({
      id,
      updated_at: 5,
      edits: [{ path: 'main.star', old_text: 'b = 2', new_text: 'b = $& 3' }],
      files: { 'lib/x.star': null },
    });
    expect(a.note).toContain('User u1 (backup)');
    expect((readProject({ id }) as { files: unknown }).files).toEqual({
      'main.star': 'a = 1\nb = $& 3\n',
    });
    expect(loadStudio().projects.map((p) => p.files)[1]).toEqual(user('u1').files);
    const b = writeProject({ id, updated_at: a.updated_at, files: { 'main.star': 'c = 1' } });
    expect(b.note).toBeUndefined();
    expect(loadStudio().projects).toHaveLength(2);
  });

  it('does not overwrite what the user is typing', () => {
    const read = readProject({ id: 'studio:u1' }) as { updated_at: number };
    let reloads = 0;
    const off = setLiveStudio({
      busy: () => false,
      flush: () => {
        const s = loadStudio();
        const typed = { ...user('u1', 9), files: { 'main.star': 'typed' } };
        saveStudio({ ...s, projects: [typed] });
      },
      reload: () => reloads++,
    });
    const change = { id: 'studio:u1', files: { 'main.star': 'agent' } };
    expect(() => writeProject({ ...change, updated_at: read.updated_at })).toThrow(/has changed/);
    expect(() => writeProject(change)).toThrow(/updated_at is missing/);
    expect(loadStudio().projects[0]?.files).toEqual({ 'main.star': 'typed' });
    expect(reloads).toBe(0);
    writeProject({ ...change, updated_at: 9 });
    expect(reloads).toBe(1);
    off();
  });

  it('saves nothing when a part is wrong', () => {
    const before = data.get('openwick.studio.v1');
    const w = (a: object) => () => writeProject({ id: 'studio:u1', updated_at: 5, ...a });
    expect(w({ files: { 'main.star': null } })).toThrow(/cannot be deleted/);
    expect(w({ files: { '../x.star': 'a' } })).toThrow(/isn't allowed/);
    expect(w({ files: { 'main.star': 'x'.repeat(70_000) } })).toThrow(/64 KiB/);
    expect(w({ edits: [{ old_text: ' = ', new_text: '' }] })).toThrow(/2 times/);
    expect(w({ edits: [{ old_text: 'zz', new_text: '' }] })).toThrow(/not in/);
    expect(() => writeProject({ name: 'A', files: { 'b.star': '' } })).toThrow(/main.star/);
    expect(() => readProject({ id: 'studio:nope' })).toThrow(/no Studio project/);
    expect(data.get('openwick.studio.v1')).toBe(before);
    full = true;
    expect(() => writeProject({ name: 'A', files: { 'main.star': '' } })).toThrow(/full/);
  });
});
