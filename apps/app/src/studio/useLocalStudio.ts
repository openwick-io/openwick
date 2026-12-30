import { useEffect, useMemo, useRef, useState } from 'react';
import { same } from '../sync/json';
import { withOthers } from '../sync/merge';
import type { Files } from './project';
import {
  MAX_PROJECTS,
  defaultState,
  loadStudio,
  projectFromTemplate,
  saveStudio,
  setLiveStudio,
  storedProjects,
  type StudioProject,
  type StudioState,
} from './store';

export interface LocalStudio {
  state: StudioState;
  project: StudioProject;
  /** Goes up when the open project was changed from outside: its editor has to start again. */
  revision: number;
  select(id: string): void;
  create(templateId: string): void;
  rename(name: string): void;
  /** Deletes the open project; the last one is replaced by a fresh template project. */
  remove(): void;
  setFiles(id: string, files: Files): void;
  /** Saves now (otherwise changes are saved shortly after the last edit). */
  flush(): void;
}

/** The Studio's projects, kept in this browser's localStorage. */
export function useLocalStudio(): LocalStudio {
  const [state, setState] = useState<StudioState>(loadStudio);
  const [revision, setRevision] = useState(0);
  const ref = useRef(state);
  ref.current = state;
  // Only write what this hook changed, so a project imported from outside (Marketplace) is not overwritten on unmount.
  const saved = useRef(state);
  const persist = useRef(() => {
    if (ref.current === saved.current) return;
    const mine = ref.current;
    // Another window of the app, or sync there, may have changed other projects meanwhile.
    const stored = storedProjects();
    const projects = stored.length
      ? withOthers(saved.current.projects, mine.projects, stored)
      : mine.projects;
    const next =
      projects === mine.projects || !projects.length
        ? mine
        : {
            ...mine,
            projects,
            activeId: projects.some((p) => p.id === mine.activeId)
              ? mine.activeId
              : (projects[0] as StudioProject).id,
          };
    saved.current = next;
    ref.current = next;
    if (next !== mine) {
      const shown = (s: StudioState) => s.projects.find((p) => p.id === s.activeId)?.files;
      setState(next);
      if (!same(shown(mine), shown(next))) setRevision((r) => r + 1);
    }
    saveStudio(next);
  });

  useEffect(() => {
    const t = setTimeout(() => persist.current(), 300);
    return () => clearTimeout(t);
  }, [state]);
  useEffect(() => {
    const save = () => persist.current();
    window.addEventListener('pagehide', save);
    return () => {
      window.removeEventListener('pagehide', save);
      save();
    };
  }, []);

  const typed = useRef(0);
  useEffect(
    () =>
      setLiveStudio({
        busy: () => Date.now() - typed.current < 5_000,
        flush: () => persist.current(),
        reload: (stay) => {
          const old = ref.current;
          const now = loadStudio();
          const here = stay && now.projects.some((p) => p.id === old.activeId);
          const next = here ? { ...now, activeId: old.activeId } : now;
          const files = (s: StudioState) =>
            JSON.stringify(s.projects.find((p) => p.id === next.activeId)?.files);
          saved.current = next;
          ref.current = next;
          setState(next);
          if (files(old) !== files(next)) setRevision((r) => r + 1);
        },
      }),
    [],
  );

  const actions = useMemo(
    () => ({
      select: (id: string) =>
        setState((s) => (s.projects.some((p) => p.id === id) ? { ...s, activeId: id } : s)),
      create: (templateId: string) =>
        setState((s) => {
          if (s.projects.length >= MAX_PROJECTS) return s;
          const p = projectFromTemplate(templateId);
          return { ...s, projects: [...s.projects, p], activeId: p.id };
        }),
      rename: (name: string) =>
        setState((s) => ({
          ...s,
          projects: s.projects.map((p) =>
            p.id === s.activeId ? { ...p, name: name.slice(0, 80), updatedAt: Date.now() } : p,
          ),
        })),
      remove: () =>
        setState((s) => {
          const rest = s.projects.filter((p) => p.id !== s.activeId);
          if (rest.length === 0) return defaultState();
          return { ...s, projects: rest, activeId: (rest[rest.length - 1] as StudioProject).id };
        }),
      setFiles: (id: string, files: Files) => {
        typed.current = Date.now();
        setState((s) => ({
          ...s,
          projects: s.projects.map((p) =>
            p.id === id ? { ...p, files, updatedAt: Date.now() } : p,
          ),
        }));
      },
      flush: () => persist.current(),
    }),
    [],
  );

  const project =
    state.projects.find((p) => p.id === state.activeId) ?? (state.projects[0] as StudioProject);
  return { state, project, revision, ...actions };
}
