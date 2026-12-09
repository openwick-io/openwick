import { LIMITS } from './limits';

export const ENTRY = 'main.star';
const SEG = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/** Name rules for one path segment (folder or file name, without slashes). Returns an error message or null. */
export function validateSegment(seg: string, isFile: boolean): string | null {
  if (!seg) return "A name can't be empty.";
  if (seg === '.' || seg === '..') return `"${seg}" isn't allowed.`;
  if (!SEG.test(seg))
    return 'Use letters, digits, _ - and . only (no spaces), starting with a letter, digit or _.';
  if (isFile && !seg.endsWith('.star')) return 'Files must end in ".star".';
  if (isFile && seg === '.star') return 'Give the file a name before ".star".';
  return null;
}

/**
 * Project path rules (engine spec: project-root-relative, `/` separated, `.star` files).
 * `others` are the paths of all other files in the project. Returns an error message or null.
 */
export function validatePath(path: string, others: Iterable<string>): string | null {
  if (!path) return 'Enter a file path.';
  if (path.startsWith('/')) return 'Paths are relative to the project root: no leading slash.';
  if (path.endsWith('/')) return "A file path can't end with a slash.";
  if (path.includes('\\')) return 'Use / as the path separator.';
  if (path.length > 120) return 'That path is too long (120 characters max).';
  const parts = path.split('/');
  if (parts.length > 6) return 'Folders can be nested at most 5 levels deep.';
  for (let i = 0; i < parts.length; i++) {
    const e = validateSegment(parts[i]!, i === parts.length - 1);
    if (e) return e;
  }
  for (const o of others) {
    if (o === path) return 'A file with this path already exists.';
    if (o.startsWith(path + '/')) return 'A folder with this name already exists.';
    if (path.startsWith(o + '/')) return `"${o}" is a file, so it can't also be a folder.`;
  }
  return null;
}

export const dirname = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
export const basename = (p: string) => p.slice(p.lastIndexOf('/') + 1);
export const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

export const byteLength = (s: string) => new TextEncoder().encode(s).length;

/** Size problems for the whole project; returns a message or null. */
export function validateSizes(files: { path: string; body: string }[]): string | null {
  if (files.length > LIMITS.files) return `A project can have at most ${LIMITS.files} files.`;
  let total = 0;
  for (const f of files) {
    const n = byteLength(f.body);
    if (n > LIMITS.fileBytes) return `${f.path} is larger than 64 KiB.`;
    total += n;
  }
  if (total > LIMITS.projectBytes) return 'The project is larger than 256 KiB.';
  return null;
}

/** Sorted tree: folders first, then files, case-insensitive. */
export type TreeNode =
  | { kind: 'dir'; name: string; path: string; children: TreeNode[] }
  | { kind: 'file'; name: string; path: string };

export function buildTree(paths: string[], emptyDirs: Iterable<string> = []): TreeNode[] {
  const root: TreeNode & { kind: 'dir' } = { kind: 'dir', name: '', path: '', children: [] };
  const dirAt = (dir: string): TreeNode & { kind: 'dir' } => {
    let cur = root;
    if (!dir) return cur;
    let acc = '';
    for (const seg of dir.split('/')) {
      acc = acc ? `${acc}/${seg}` : seg;
      let next = cur.children.find((c) => c.kind === 'dir' && c.name === seg) as
        (TreeNode & { kind: 'dir' }) | undefined;
      if (!next) {
        next = { kind: 'dir', name: seg, path: acc, children: [] };
        cur.children.push(next);
      }
      cur = next;
    }
    return cur;
  };
  for (const d of emptyDirs) dirAt(d);
  for (const p of paths)
    dirAt(dirname(p)).children.push({ kind: 'file', name: basename(p), path: p });
  const sort = (n: TreeNode) => {
    if (n.kind !== 'dir') return;
    n.children.sort((a, b) =>
      a.kind !== b.kind
        ? a.kind === 'dir'
          ? -1
          : 1
        : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
    );
    n.children.forEach(sort);
  };
  sort(root);
  return root.children;
}
