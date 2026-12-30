import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { AppDialog } from '../components/AppDialogs';
import type { AddScriptSpec } from '../components/Library';
import type { useToasts } from '../components/Toasts';
import type { Workspace } from '../state/workspace';
import { resolveKind, type EditorDraft } from './draft';
import { extractParams, parseHeader } from './header';
import { newScriptId, scriptStore, useScriptStore } from './store';
import { STARTER_SCRIPT } from './template';
import type { MyScript } from './types';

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
    (patch: Partial<EditorDraft>) => setDraft((d) => ({ ...d, ...patch })),
    [],
  );
  const openInEditor = useCallback(
    (m: MyScript) => {
      setDraft({
        id: m.id,
        name: m.name,
        kind: parseHeader(m.source).kind ? 'auto' : m.kind,
        source: m.source,
        saved: true,
      });
      setDialog(null);
      update({ bottomTab: 'editor', bottomOpen: true });
    },
    [setDialog, update],
  );
  const saveDraft = useCallback(() => {
    const d = draftRef.current;
    const rec = scriptStore().saveMine({
      id: d.id,
      name: d.name,
      kind: resolveKind(d),
      source: d.source,
    });
    setDraft((cur) => (cur.id === rec.id ? { ...cur, name: rec.name, saved: true } : cur));
    toast({ title: 'Saved to My scripts', body: rec.name });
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
    mine: scriptsState.mine,
    patchDraft,
    openInEditor,
    saveDraft,
    runDraft,
    newDraft,
    openMine,
  };
}
