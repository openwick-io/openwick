import { useEffect, useMemo, useRef, useState } from 'react';
import type { Files } from './project';
import {
  MAX_PROJECTS,
  defaultState,
  loadStudio,
  projectFromTemplate,
  saveStudio,
  type RemoteLink,
  type StudioProject,
  type StudioState,
} from './store';

export interface LocalStudio {
  state: StudioState;
  project: StudioProject;
  select(id: string): void;
  create(templateId: string): void;
  rename(name: string): void;
  /** Deletes the open project; the last one is replaced by a fresh template project. */
  remove(): void;
  setFiles(id: string, files: Files): void;
  /** Links the project to its listing on openwick.io (or clears the link). */
  setRemote(id: string, remote: RemoteLink | undefined): void;
  /** Saves now (otherwise changes are saved shortly after the last edit). */
  flush(): void;
}

/** The Studio's projects, kept in this browser's localStorage. */
export function useLocalStudio(): LocalStudio {
  const [state, setState] = useState<StudioState>(loadStudio);
  const ref = useRef(state);
  ref.current = state;
  // Only write what this hook changed, so a project imported from outside (Marketplace) is not overwritten on unmount.
  const saved = useRef(state);
  const persist = useRef(() => {
    if (ref.current === saved.current) return;
    saved.current = ref.current;
    saveStudio(ref.current);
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
      setFiles: (id: string, files: Files) =>
        setState((s) => ({
          ...s,
          projects: s.projects.map((p) =>
            p.id === id ? { ...p, files, updatedAt: Date.now() } : p,
          ),
        })),
      setRemote: (id: string, remote: RemoteLink | undefined) =>
        setState((s) => ({
          ...s,
          projects: s.projects.map((p) => (p.id === id ? { ...p, remote } : p)),
        })),
      flush: () => persist.current(),
    }),
    [],
  );

  const project =
    state.projects.find((p) => p.id === state.activeId) ?? (state.projects[0] as StudioProject);
  return { state, project, ...actions };
}
