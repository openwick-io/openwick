/** Studio persistence (localStorage, same conventions as scripts/store.ts). Nothing leaves the device. */
import { ENTRY, LIMITS, validatePath } from '@openwick/studio';
import { readJson, writeJson } from '../lib/storage';
import type { Files } from './project';
import { TEMPLATES } from './templates';

export const STUDIO_KEY = 'openwick.studio.v1';
export const MAX_PROJECTS = 40;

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
  /** Shows what is stored now. */
  reload(): void;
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

function sanitizeProject(v: unknown): StudioProject | null {
  if (!isObj(v) || typeof v.id !== 'string' || !isObj(v.files)) return null;
  const files: Files = {};
  for (const [p, src] of Object.entries(v.files)) {
    if (typeof src !== 'string' || src.length > LIMITS.fileBytes) continue;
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

/** `orNothing`: when it does not fit, what was stored stays and the answer is false. */
export function saveStudio(s: StudioState, orNothing = false): boolean {
  return writeJson(STUDIO_KEY, s, orNothing);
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
