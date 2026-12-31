import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_NOTES, notes } from '../sync/notes';
import {
  applyProjects,
  loadStudio,
  projectFromTemplate,
  projectsToSync,
  saveStudio,
  setLiveStudio,
  storedProjects,
  type StudioProject,
} from './store';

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
    key: () => null,
    length: 0,
  },
});
const project = (id: string, body = 'a = 1'): StudioProject => ({
  id,
  name: id,
  files: { 'main.star': body },
  updatedAt: 1,
});
const save = (projects: StudioProject[], activeId = projects[0]!.id) =>
  saveStudio({ v: 1, projects, activeId });
const names = () => loadStudio().projects.map((p) => p.id);

beforeEach(() => {
  data.clear();
  full = false;
  notes.set(NO_NOTES);
});

describe('Studio projects and sync', () => {
  it('a template nobody changed is not synced, and stays', () => {
    expect(projectsToSync()).toEqual([]);
    const t = projectFromTemplate('ema-cross');
    save([t, project('mine')]);
    expect(projectsToSync().map((p) => p.id)).toEqual(['mine']);
    expect(applyProjects([project('mine'), project('other')])).toBe('done');
    expect(names()).toEqual(['mine', 'other', t.id]);
    save([t]);
    applyProjects([project('mine')]);
    expect(names()).toEqual(['mine']);
    // Edited, and later the same as the template again: it is a project of the user.
    save([{ ...t, files: { 'main.star': 'x' } }]);
    save([t]);
    expect(projectsToSync().map((p) => p.id)).toEqual([t.id]);
  });

  it('notes edits and deletions of the user, not what sync did', () => {
    save([project('a'), project('b')]);
    expect(Object.keys(notes.get()!.t.project!)).toEqual(['a', 'b']);
    const before = notes.get();
    applyProjects([project('a', 'news'), project('c')]);
    expect(notes.get()).toEqual(before);
    save([project('c')]);
    expect(Object.keys(notes.get()!.gone.project!)).toEqual(['a']);
    applyProjects([]);
    expect(storedProjects()).toEqual([]);
  });

  it('waits while the user types in the project that would change, and opens the copy afterwards', () => {
    save([project('a'), project('b')]);
    let busy = true;
    const off = setLiveStudio({ flush: () => {}, reload: () => {}, busy: () => busy });
    expect(applyProjects([project('a'), project('b', 'news')])).toBe('done');
    const next = [project('a', 'theirs'), project('b', 'news'), project('copy')];
    expect(applyProjects(next, new Map([['a', 'copy']]))).toBe('busy');
    expect(names()).toEqual(['a', 'b']);
    busy = false;
    expect(applyProjects(next, new Map([['a', 'copy']]))).toBe('done');
    expect(loadStudio().activeId).toBe('copy');
    full = true;
    expect(applyProjects([project('a')])).toBe('full');
    expect(names()).toEqual(['a', 'b', 'copy']);
    off();
  });

  it('a file that is too large is not dropped', () => {
    save([project('a', 'x'.repeat(70_000))]);
    expect(loadStudio().projects[0]!.files['main.star']).toHaveLength(70_000);
  });
});
