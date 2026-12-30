/** Studio projects for agents: the same projects the user sees in the Studio. */
import { ENTRY, kindOf, validatePath, validateSizes } from '@openwick/studio';
import type { Files } from '../studio/project';
import {
  MAX_PROJECTS,
  liveStudio,
  loadStudio,
  newProjectId,
  saveStudio,
  type StudioProject,
  type StudioState,
} from '../studio/store';
import { TEMPLATES } from '../studio/templates';
import { agentStore } from './store';

type Args = Record<string, unknown>;

const PREFIX = 'studio:';
const fail = (message: string): never => {
  throw new Error(message);
};
const isObj = (v: unknown): v is Args => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Projects of the user that already have a copy from before the first change in this session. */
const backedUp = new Set<string>();

/** The stored projects, with what the user has just typed in the open Studio. */
function current(): StudioState {
  liveStudio()?.flush();
  return loadStudio();
}

function store(state: StudioState, changed: StudioProject): void {
  const fits = saveStudio(state, true);
  const saved = loadStudio().projects.find((p) => p.id === changed.id);
  if (!fits || JSON.stringify(saved?.files) !== JSON.stringify(changed.files))
    fail('The project could not be saved: the storage of the app is full.');
  liveStudio()?.reload();
}

function find(state: StudioState, a: Args): StudioProject {
  const id = typeof a.id === 'string' ? a.id.replace(PREFIX, '') : fail('id is missing.');
  return (
    state.projects.find((p) => p.id === id) ??
    fail('There is no Studio project with this id. See studio_list.')
  );
}

const summary = (p: StudioProject) => ({
  id: PREFIX + p.id,
  name: p.name,
  kind: kindOf(p.files),
  updated_at: p.updatedAt,
});

export function listProjects() {
  const state = current();
  return {
    projects: state.projects.map((p) => ({
      ...summary(p),
      files: Object.keys(p.files).sort(),
      selected: p.id === state.activeId,
      made_by_agent: agentStore.isCreated(PREFIX + p.id),
    })),
    studio_is_open: liveStudio() !== null,
    templates: TEMPLATES.map((t) => ({ id: t.id, name: t.name, description: t.description })),
  };
}

export function readProject(a: Args) {
  const p = find(current(), a);
  if (a.path === undefined) return { ...summary(p), files: p.files };
  const path = String(a.path);
  const body = p.files[path];
  if (body === undefined)
    return fail(`There is no file "${path}". Files: ${Object.keys(p.files).join(', ')}.`);
  return { ...summary(p), files: { [path]: body } };
}

/** The files after the change. Nothing is saved when one part of it is wrong. */
export function applyChanges(before: Files, a: Args): Files {
  const files = { ...before };
  if (a.files !== undefined) {
    if (!isObj(a.files)) fail('files must be an object: {"main.star": "source"}.');
    for (const [path, body] of Object.entries(a.files as Args)) {
      if (body === null) {
        if (path === ENTRY) fail(`${ENTRY} cannot be deleted: every project starts there.`);
        if (!(path in files)) fail(`There is no file "${path}" to delete.`);
        delete files[path];
      } else if (typeof body === 'string') files[path] = body;
      else fail(`The content of ${path} must be text, or null to delete the file.`);
    }
  }
  if (a.edits !== undefined) {
    if (!Array.isArray(a.edits)) fail('edits must be a list.');
    (a.edits as unknown[]).forEach((e, i) => {
      const at = `Edit ${i + 1}`;
      if (!isObj(e) || typeof e.old_text !== 'string' || typeof e.new_text !== 'string')
        return fail(`${at} needs path, old_text and new_text.`);
      const path = typeof e.path === 'string' ? e.path : ENTRY;
      const body = files[path] ?? fail(`${at}: there is no file "${path}".`);
      const n = e.old_text === '' ? 0 : body.split(e.old_text).length - 1;
      if (n !== 1)
        fail(`${at}: old_text is ${n === 0 ? 'not in' : `${n} times in`} ${path}. Nothing saved.`);
      const start = body.indexOf(e.old_text);
      files[path] = body.slice(0, start) + e.new_text + body.slice(start + e.old_text.length);
    });
  }
  const paths = Object.keys(files);
  if (!paths.includes(ENTRY)) fail(`A project needs the file ${ENTRY}.`);
  for (const path of paths) {
    const wrong = validatePath(
      path,
      paths.filter((x) => x !== path),
    );
    if (wrong) fail(`${path}: ${wrong}`);
  }
  const wrong = validateSizes(paths.map((path) => ({ path, body: files[path] as string })));
  if (wrong) fail(wrong);
  return files;
}

export function writeProject(a: Args) {
  const state = current();
  const full = () =>
    fail(`The Studio has room for ${MAX_PROJECTS} projects. The user has to delete one first.`);
  const name = typeof a.name === 'string' ? a.name.trim().slice(0, 80) : '';

  if (a.id === undefined) {
    if (!name) fail('A new project needs a name.');
    if (state.projects.length >= MAX_PROJECTS) full();
    const template =
      a.template === undefined
        ? undefined
        : (TEMPLATES.find((t) => t.id === a.template) ??
          fail(`Templates: ${TEMPLATES.map((t) => t.id).join(', ')}.`));
    const files = applyChanges(template ? template.files : {}, a);
    const p: StudioProject = { id: newProjectId(), name, files, updatedAt: Date.now() };
    // The user keeps the project they are working on.
    store({ ...state, projects: [...state.projects, p] }, p);
    agentStore.markCreated(PREFIX + p.id);
    return { ...summary(p), files: Object.keys(p.files).sort() };
  }

  const old = find(state, a);
  if (a.template !== undefined) fail('template is only for a new project.');
  if (a.updated_at !== old.updatedAt)
    fail(
      a.updated_at === undefined
        ? 'updated_at is missing. Take it from studio_read, so that nothing the user typed is lost.'
        : 'The project has changed since you read it. Read it again with studio_read.',
    );
  const files = applyChanges(old.files, a);
  const p = {
    ...old,
    name: name || old.name,
    files,
    updatedAt: Math.max(Date.now(), old.updatedAt + 1),
  };
  const projects = state.projects.map((x) => (x.id === p.id ? p : x));
  const needsCopy = !agentStore.isCreated(PREFIX + p.id) && !backedUp.has(p.id);
  let copy: StudioProject | undefined;
  if (needsCopy) {
    if (projects.length >= MAX_PROJECTS) full();
    copy = { ...old, id: newProjectId(), name: `${old.name.slice(0, 70)} (backup)` };
    projects.push(copy);
  }
  store({ ...state, projects }, p);
  if (copy) backedUp.add(p.id);
  return {
    ...summary(p),
    files: Object.keys(p.files).sort(),
    ...(copy
      ? { note: `The user made this project. Their version is kept as "${copy.name}".` }
      : {}),
  };
}

/** Makes a project the selected one. The caller shows the Studio. */
export function selectProject(a: Args) {
  const state = current();
  const p = find(state, a);
  if (state.activeId !== p.id) {
    saveStudio({ ...state, activeId: p.id });
    liveStudio()?.reload();
  }
  return { ...summary(p), studio_is_open: true };
}
