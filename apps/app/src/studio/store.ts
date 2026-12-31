/** Studio persistence (localStorage, same conventions as scripts/store.ts). Only account sync with Cloud Pro sends it anywhere. */
import { ENTRY, LIMITS, validatePath } from '@openwick/studio';
import { readJson, writeJson } from '../lib/storage';
import { same } from '../sync/json';
import { notes } from '../sync/notes';
import type { Files } from './project';
import { TEMPLATES } from './templates';

export const STUDIO_KEY = 'openwick.studio.v1';
export const MAX_PROJECTS = 40;
/** The editor warns above 64 KB. A file that is somewhat larger is kept anyway, so that nothing the user typed is gone. */
const MAX_STORED = 16 * LIMITS.fileBytes;

export interface StudioProject {
  id: string;
  name: string;
  files: Files;
  updatedAt: number;
}

export interface StudioState {
  v: 1;
  projects: StudioProject[];
  activeId: string;
}

/** The open Studio, for changes that come from outside its own view (AI agents). */
export interface LiveStudio {
  /** Saves what the user has typed. */
  flush(): void;
  /** Shows what is stored now. `stay`: another window saved it, so the open project stays open here. */
  reload(stay?: boolean): void;
  /** The user is typing. */
  busy(): boolean;
}
let live: LiveStudio | null = null;
export const liveStudio = (): LiveStudio | null => live;
/** Returns the function that takes it away again. */
export function setLiveStudio(s: LiveStudio): () => void {
  live = s;
  return () => {
    if (live === s) live = null;
  };
}

let counter = 0;
export function newProjectId(): string {
  counter = (counter + 1) % 1e6;
  return `p${Date.now().toString(36)}${counter.toString(36)}`;
}

export function projectFromTemplate(templateId: string): StudioProject {
  const t =
    TEMPLATES.find((x) => x.id === templateId) ?? (TEMPLATES[0] as (typeof TEMPLATES)[number]);
  return { id: newProjectId(), name: t.name, files: { ...t.files }, updatedAt: Date.now() };
}

export function defaultState(): StudioState {
  const p = projectFromTemplate('ema-cross');
  return { v: 1, projects: [p], activeId: p.id };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export function sanitizeProject(v: unknown): StudioProject | null {
  if (!isObj(v) || typeof v.id !== 'string' || !isObj(v.files)) return null;
  const files: Files = {};
  for (const [p, src] of Object.entries(v.files)) {
    if (typeof src !== 'string' || src.length > MAX_STORED) continue;
    if (Object.keys(files).length >= LIMITS.files) break;
    if (validatePath(p, Object.keys(files)) !== null) continue;
    files[p] = src;
  }
  if (!(ENTRY in files)) return null;
  return {
    id: v.id.slice(0, 64),
    name: String(v.name ?? 'Untitled').slice(0, 80) || 'Untitled',
    files,
    updatedAt: typeof v.updatedAt === 'number' && Number.isFinite(v.updatedAt) ? v.updatedAt : 0,
  };
}

/** Reads whatever is stored (also older states with backtest settings, which are ignored). */
export function sanitizeStudio(raw: unknown): StudioState {
  const d = defaultState();
  if (!isObj(raw) || !Array.isArray(raw.projects)) return d;
  const projects: StudioProject[] = [];
  for (const p of raw.projects) {
    const sp = sanitizeProject(p);
    if (sp && !projects.some((x) => x.id === sp.id)) projects.push(sp);
    if (projects.length >= MAX_PROJECTS) break;
  }
  if (projects.length === 0) return d;
  const activeId =
    typeof raw.activeId === 'string' && projects.some((p) => p.id === raw.activeId)
      ? raw.activeId
      : (projects[0] as StudioProject).id;
  return { v: 1, projects, activeId };
}

export function loadStudio(): StudioState {
  return sanitizeStudio(readJson<unknown>(STUDIO_KEY));
}

/** The projects that are really stored, without the one a new Studio starts with. */
export function storedProjects(): StudioProject[] {
  const raw = readJson<{ projects?: unknown }>(STUDIO_KEY);
  return Array.isArray(raw?.projects) && raw.projects.length ? sanitizeStudio(raw).projects : [];
}

/** A template nobody has changed. It is on every device already. */
const untouched = (p: StudioProject): boolean =>
  TEMPLATES.some((t) => t.name === p.name && same(t.files, p.files));

/** An edit of the user or an agent. `orNothing`: when it does not fit, what was stored stays and the answer is false. */
export function saveStudio(s: StudioState, orNothing = false): boolean {
  const before = notes.get() ? storedProjects() : [];
  const old = new Set(before.map((p) => p.id));
  if (!writeJson(STUDIO_KEY, s, orNothing) && orNothing) return false;
  notes.workspace(
    'project',
    before,
    s.projects.filter((p) => old.has(p.id) || !untouched(p)),
  );
  return true;
}

/** Not of interest for other devices: a template that was never edited. */
const hidden = (p: StudioProject): boolean =>
  untouched(p) && notes.get()?.t.project?.[p.id] === undefined;
/** For sync: the projects of the user, with what was just typed. */
export function projectsToSync(): StudioProject[] {
  live?.flush();
  return storedProjects().filter((p) => !hidden(p));
}
/** From sync. `copies`: of a project that was changed on two devices, the one with the text of this device. */
export function applyProjects(
  list: StudioProject[],
  copies: ReadonlyMap<string, string> = new Map(),
): 'done' | 'full' | 'busy' {
  const now = loadStudio();
  const active = copies.get(now.activeId) ?? now.activeId;
  const shown = (l: StudioProject[]) => l.find((p) => p.id === now.activeId);
  if (live?.busy() && !same(shown(now.projects)?.files, shown(list)?.files)) {
    const stored = shown(storedProjects());
    if (stored && !hidden(stored)) return 'busy';
  }
  const here = new Set(list.map((p) => p.id));
  const stored = storedProjects();
  // Only the project a new Studio starts with, never touched: it gives way.
  const starter = stored.length === 1 && list.length > 0;
  const mine = starter ? [] : stored.filter((p) => hidden(p) && !here.has(p.id));
  const projects = [...list, ...mine].slice(0, Math.max(MAX_PROJECTS, list.length));
  const activeId = projects.some((p) => p.id === active) ? active : (projects[0]?.id ?? '');
  if (!writeJson(STUDIO_KEY, { v: 1, projects, activeId } satisfies StudioState, true))
    return 'full';
  live?.reload();
  return 'done';
}

/**
 * Adds a project (for example a forked marketplace listing) to the stored Studio and makes it the open one. Returns
 * false when the project limit is reached or the files are not a valid project.
 */
export function addProjectToStore(name: string, files: Files): boolean {
  const state = loadStudio();
  if (state.projects.length >= MAX_PROJECTS) return false;
  const p = sanitizeProject({ id: newProjectId(), name, files, updatedAt: Date.now() });
  if (!p) return false;
  saveStudio({ ...state, projects: [...state.projects, p], activeId: p.id });
  return true;
}
