import { detectKind } from './header';
import type { ScriptKind } from './types';

export interface EditorDraft {
  id: string;
  name: string;
  /** `auto` follows the `# kind:` header (or whether the script calls signal()). */
  kind: 'auto' | ScriptKind;
  source: string;
  /** Matches what is stored in My scripts. */
  saved: boolean;
  /** The stored source this one started from: sync may change it meanwhile. */
  base?: string;
}

export function resolveKind(d: Pick<EditorDraft, 'kind' | 'source'>): ScriptKind {
  return d.kind === 'auto' ? detectKind(d.source) : d.kind;
}
