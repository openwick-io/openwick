import { extractParams } from './header';
import type { ParamDef } from './types';

/** Longest source the chart, the store and the sync keep. */
export const MAX_SOURCE = 100_000;
export const MAIN = 'main.star';

type Files = Record<string, string>;

/**
 * A script of several files is kept as one text, so that everything that stores a source (charts, installed scripts,
 * sync) keeps all of its files, also in versions that do not know about them. Those run the first line and show it.
 */
const FIRST = 'fail("This script has several files. Update Openwick to use it.")\n';

const main1st = (files: Files): string[] => [
  MAIN,
  ...Object.keys(files)
    .filter((p) => p !== MAIN)
    .sort(),
];

/** One text for the files. Null when they are too large for the chart, or without main.star. */
export function packFiles(files: Files): string | null {
  const main = files[MAIN];
  if (main === undefined) return null;
  const text =
    Object.keys(files).length === 1
      ? main
      : FIRST + JSON.stringify(Object.fromEntries(main1st(files).map((p) => [p, files[p]])));
  return text.length <= MAX_SOURCE ? text : null;
}

/** The files of a source; `main.star` alone for a plain script. */
export function unpackFiles(source: string): Files {
  const plain = { [MAIN]: source };
  if (!source.startsWith(FIRST)) return plain;
  try {
    const v = JSON.parse(source.slice(FIRST.length)) as unknown;
    if (typeof v !== 'object' || v === null || !(MAIN in v)) return plain;
    return Object.values(v).every((x) => typeof x === 'string') ? (v as Files) : plain;
  } catch {
    return plain;
  }
}

export const isPacked = (source: string): boolean => Object.keys(unpackFiles(source)).length > 1;

/** The settings of all files. For a name that is there twice, main.star decides. */
export function filesParams(files: Files): ParamDef[] {
  const out = new Map<string, ParamDef>();
  for (const p of main1st(files))
    for (const d of extractParams(files[p] ?? '')) if (!out.has(d.name)) out.set(d.name, d);
  return [...out.values()];
}

export interface ScriptProblem {
  message: string;
  line: number | null;
  file?: string | null;
}
/** "Line 3: …", with the file when it is not the main one. */
export function problemText(e: ScriptProblem | undefined): string {
  if (!e) return '';
  const file = e.file && e.file !== MAIN ? e.file : '';
  const at = e.line ? (file ? `${file}, line ${e.line}` : `Line ${e.line}`) : file;
  return at ? `${at}: ${e.message}` : e.message;
}
