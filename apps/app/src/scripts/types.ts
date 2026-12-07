/** Types shared by the script library, the local store and the runtime. */

export type ScriptKind = 'indicator' | 'strategy';
export type ParamType = 'int' | 'float' | 'bool' | 'string';
export type ParamValue = number | boolean | string;

export interface ParamDef {
  name: string;
  default: ParamValue;
  type: ParamType;
}

/** One script in the library catalogue (`index.json`, format 1). */
export interface CatalogueEntry {
  id: string;
  name: string;
  kind: ScriptKind;
  category: string;
  tags: string[];
  version: string;
  author: string;
  license: string;
  description: string;
  /** Path relative to the library base URL, e.g. `scripts/strategies/ema-cross.star`. */
  path: string;
  sha256: string;
  bytes: number;
  params: ParamDef[];
}

export interface CatalogueIndex {
  format: 1;
  scripts: CatalogueEntry[];
}

/** The bundled offline copy of the library (lazy-loaded, see scripts/sync-library.mjs). */
export interface LibrarySnapshot {
  index: CatalogueIndex;
  /** Script source by catalogue id. */
  sources: Record<string, string>;
  /** Library commit the snapshot was taken from, when known. */
  commit: string | null;
}

/** A library script installed on this device (works fully offline). */
export interface InstalledScript {
  id: string;
  name: string;
  kind: ScriptKind;
  category: string;
  version: string;
  author: string;
  license: string;
  description: string;
  sha256: string;
  source: string;
  params: ParamDef[];
  installedAt: number;
}

/** A script the user wrote or copied into "My scripts". */
export interface MyScript {
  id: string;
  name: string;
  kind: ScriptKind;
  source: string;
  updatedAt: number;
  /** Set once published on the Openwick platform (free listing). */
  remote?: { id: string; slug: string; published: boolean };
}
