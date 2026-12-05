/** Studio projects: a set of `.star` files (entry `main.star`), parameter discovery and diagnostics. */
import { extractParams } from '../scripts/header';
import type { ParamDef } from '../scripts/types';
import { locateInLine } from './tokenizer';

export const ENTRY = 'main.star';
export const MAX_FILES = 50;
export const MAX_FILE_BYTES = 64 * 1024;
export const PATH_RE = /^[a-z0-9_-]+(\/[a-z0-9_-]+){0,3}\.star$/;

export type Files = Record<string, string>;

export interface Diagnostic {
  file: string;
  /** 1-based. */
  line: number;
  /** 1-based. */
  column: number;
  length: number;
  message: string;
}

/** `null` when the path is acceptable for a new file in `files`. */
export function validatePath(path: string, files: Files): string | null {
  if (!PATH_RE.test(path))
    return 'Use lowercase letters, digits, _ - and / ending in .star (max 4 folders)';
  if (path in files) return 'A file with this name exists';
  if (Object.keys(files).length >= MAX_FILES) return `At most ${MAX_FILES} files`;
  return null;
}

/** File names, entry first, then alphabetical. */
export function sortedPaths(files: Files): string[] {
  return Object.keys(files).sort((a, b) =>
    a === ENTRY ? -1 : b === ENTRY ? 1 : a.localeCompare(b),
  );
}

/** `param()` calls of every file (entry first); first definition of a name wins. */
export function projectParams(files: Files): ParamDef[] {
  const seen = new Set<string>();
  const out: ParamDef[] = [];
  for (const p of sortedPaths(files))
    for (const d of extractParams(files[p] as string)) {
      if (seen.has(d.name)) continue;
      seen.add(d.name);
      out.push(d);
    }
  return out;
}

/** Turn an engine error ({message, line, file}) into an editor diagnostic with a column. */
export function toDiagnostic(
  err: { message: string; line: number | null; file?: string },
  files: Files,
): Diagnostic {
  const file = err.file && err.file in files ? err.file : ENTRY;
  const lines = (files[file] ?? '').split('\n');
  const line = Math.min(Math.max(1, err.line ?? 1), Math.max(1, lines.length));
  const text = lines[line - 1] ?? '';
  const loc = locateInLine(text, err.message);
  return { file, line, column: loc.column + 1, length: loc.length, message: err.message };
}

export function totalBytes(files: Files): number {
  return Object.values(files).reduce((n, s) => n + new TextEncoder().encode(s).length, 0);
}
