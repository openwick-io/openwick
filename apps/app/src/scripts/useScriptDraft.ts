import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { AppDialog } from '../components/AppDialogs';
import type { AddScriptSpec } from '../components/Library';
import type { useToasts } from '../components/Toasts';
import type { Workspace } from '../state/workspace';
import { resolveKind, type EditorDraft } from './draft';
import { extractParams, parseHeader } from './header';
import { newScriptId, scriptStore, useScriptStore } from './store';
import { STARTER_SCRIPT } from './template';
import type { MyScript } from './types';

const draftOf = (m: MyScript): EditorDraft => ({
  id: m.id,
  name: m.name,
  kind: parseHeader(m.source).kind ? 'auto' : m.kind,
  source: m.source,
  saved: true,
  base: m.source,
});

/** The script in the editor. Everything passed in has to stay the same function between renders. */
export function useScriptDraft(p: {
  addScript: (spec: AddScriptSpec, opts?: { replace?: boolean; quiet?: boolean }) => void;
  update: (patch: Partial<Workspace>) => void;
  setDialog: Dispatch<SetStateAction<AppDialog>>;
  toast: ReturnType<typeof useToasts>['push'];
}) {
  const { addScript, update, setDialog, toast } = p;
  const { state: scriptsState } = useScriptStore();
  const [draft, setDraft] = useState<EditorDraft>(() => ({
    id: newScriptId(),
    name: '',
    kind: 'auto',
    source: STARTER_SCRIPT,
    saved: false,
  }));
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const patchDraft = useCallback(
    (patch: Partial<EditorDraft>) =>
      setDraft((d) => {
        const next = { ...d, ...patch };
        return patch.saved ? { ...next, base: next.source } : next;
      }),
    [],
  );
  // Changed on another device, and nothing was typed here: show the new one.
  const { mine } = scriptsState;
  useEffect(() => {
    setDraft((d) => {
      const m = d.saved ? mine.find((x) => x.id === d.id) : undefined;
      if (!m || (m.source === d.source && m.name === d.name)) return d;
      // Changed on both: go on with the copy that has the text of this device (Engine.mergeItems).
      const copy = mine.find((x) => x.id.startsWith('c-') && x.source === d.source);
      return draftOf(m.source !== d.source && copy ? copy : m);
    });
  }, [mine]);
  const openInEditor = useCallback(
    (m: MyScript) => {
      setDraft(draftOf(m));
      setDialog(null);
      update({ bottomTab: 'editor', bottomOpen: true });
    },
    [setDialog, update],
  );
  const saveDraft = useCallback(() => {
    const d = draftRef.current;
    const now = scriptStore()
      .fresh()
      .mine.find((m) => m.id === d.id);
    const name = d.name.trim() || parseHeader(d.source).name || 'Untitled script';
    // Another device changed it since it was opened here: both stay.
    const copy = !!now && d.base !== undefined && now.source !== d.base && now.source !== d.source;
    const rec = scriptStore().saveMine({
      id: copy ? newScriptId() : d.id,
      name: copy ? `${name.slice(0, 110)} (copy)` : d.name,
      kind: resolveKind(d),
      source: d.source,
    });
    setDraft((cur) =>
      cur.id === d.id
        ? { ...cur, id: rec.id, name: rec.name, saved: cur.source === d.source, base: rec.source }
        : cur,
    );
    toast(
      copy
        ? { title: `Saved as “${rec.name}”`, body: 'Another device changed this script too.' }
        : { title: 'Saved to My scripts', body: rec.name },
    );
  }, [toast]);
  const runDraft = useCallback(() => {
    const d = draftRef.current;
    addScript(
      {
        scriptId: `my:${d.id}`,
        name: d.name.trim() || parseHeader(d.source).name || 'My script',
        kind: resolveKind(d),
        version: '',
        source: d.source,
        schema: extractParams(d.source),
      },
      { replace: true, quiet: true },
    );
  }, [addScript]);
  const newDraft = useCallback(
    () =>
      setDraft({ id: newScriptId(), name: '', kind: 'auto', source: STARTER_SCRIPT, saved: false }),
    [],
  );
  const openMine = useCallback(
    (id: string) => {
      const m = scriptStore()
        .get()
        .mine.find((x) => x.id === id);
      if (m) openInEditor(m);
    },
    [openInEditor],
  );
  return {
    draft,
    draftRef,
    mine,
    patchDraft,
    openInEditor,
    saveDraft,
    runDraft,
    newDraft,
    openMine,
  };
}
