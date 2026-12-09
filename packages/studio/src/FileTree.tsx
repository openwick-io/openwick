import { useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent, KeyboardEvent } from 'react';
import { SxI } from './icons';
import { ENTRY, basename, buildTree, dirname, join, validatePath, validateSegment } from './paths';
import type { TreeNode } from './paths';

export type TreeFile = { id: string; path: string; dirty: boolean; broken?: boolean };

export type TreeOps = {
  open: (id: string) => void;
  /** Create a file (path validated by the tree). */
  createFile: (path: string) => void;
  createFolder: (path: string) => void;
  /** Rename/move a file or folder (all affected files are renamed). Returns an error message to show, or null. */
  move: (from: string, to: string, isDir: boolean) => string | null;
  remove: (path: string, isDir: boolean) => void;
};

type Edit = {
  kind: 'file' | 'folder' | 'rename';
  dir: string;
  target?: string;
  isDir?: boolean;
  value: string;
};
type Menu = { x: number; y: number; path: string; isDir: boolean } | null;

export function FileTree({
  files,
  emptyDirs,
  activeId,
  ops,
}: {
  files: TreeFile[];
  emptyDirs: string[];
  activeId: string | null;
  ops: TreeOps;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [sel, setSel] = useState<{ path: string; isDir: boolean } | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [err, setErr] = useState('');
  const [menu, setMenu] = useState<Menu>(null);
  const [drop, setDrop] = useState<string | null>(null); // dir path ("" = root) currently hovered while dragging
  const drag = useRef<{ path: string; isDir: boolean } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const finished = useRef(false); // an edit row commits/cancels exactly once (Enter then blur must not run twice)

  const byPath = useMemo(() => new Map(files.map((f) => [f.path, f])), [files]);
  const tree = useMemo(
    () =>
      buildTree(
        files.map((f) => f.path),
        emptyDirs,
      ),
    [files, emptyDirs],
  );
  const allPaths = useMemo(() => files.map((f) => f.path), [files]);

  // Keep selection in step with the active editor tab.
  useEffect(() => {
    const f = files.find((x) => x.id === activeId);
    if (f) setSel({ path: f.path, isDir: false });
  }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('blur', close);
    };
  }, [menu]);

  // Visible rows for keyboard navigation.
  const rows = useMemo(() => {
    const out: { path: string; isDir: boolean }[] = [];
    const walk = (nodes: TreeNode[]) =>
      nodes.forEach((n) => {
        out.push({ path: n.path, isDir: n.kind === 'dir' });
        if (n.kind === 'dir' && !collapsed.has(n.path)) walk(n.children);
      });
    walk(tree);
    return out;
  }, [tree, collapsed]);

  const check = (e: Edit): string => {
    const v = e.value.trim();
    if (!v) return '';
    if (e.kind === 'rename') {
      const to = join(e.dir, v);
      if (e.isDir) {
        const bad = validateSegment(v, false);
        if (bad) return bad;
        if (
          to !== e.target &&
          (allPaths.some((p) => p.startsWith(to + '/')) || allPaths.includes(to))
        )
          return 'That name is already taken.';
        return '';
      }
      return (
        validatePath(
          to,
          allPaths.filter((p) => p !== e.target),
        ) ?? ''
      );
    }
    if (e.kind === 'folder') {
      const bad = validatePath(join(e.dir, v) + '/x.star', allPaths);
      return bad && !bad.includes('x.star') ? bad : '';
    }
    return validatePath(join(e.dir, v), allPaths) ?? '';
  };

  const commit = () => {
    if (!edit || finished.current) return;
    const v = edit.value.trim();
    if (!v) return cancel();
    const bad = check(edit);
    if (bad) return setErr(bad);
    if (edit.kind === 'file') ops.createFile(join(edit.dir, v));
    else if (edit.kind === 'folder') {
      ops.createFolder(join(edit.dir, v));
      setCollapsed((c) => {
        const n = new Set(c);
        n.delete(join(edit.dir, v));
        return n;
      });
    } else if (edit.target !== undefined) {
      const m = ops.move(edit.target, join(edit.dir, v), !!edit.isDir);
      if (m) return setErr(m);
    }
    cancel();
  };
  const cancel = () => {
    finished.current = true;
    setEdit(null);
    setErr('');
    root.current?.focus();
  };

  const startNew = (kind: 'file' | 'folder', dir: string) => {
    if (dir) setCollapsed((c) => (c.has(dir) ? new Set([...c].filter((x) => x !== dir)) : c));
    finished.current = false;
    setEdit({ kind, dir, value: '' });
    setErr('');
  };
  const startRename = (path: string, isDir: boolean) => {
    if (!isDir && path === ENTRY) {
      // Allowed, but warn through the validator only if it would break the entry point; renaming main.star removes the entry.
    }
    finished.current = false;
    setEdit({ kind: 'rename', dir: dirname(path), target: path, isDir, value: basename(path) });
    setErr('');
  };
  const targetDir = () => (sel ? (sel.isDir ? sel.path : dirname(sel.path)) : '');

  const onKey = (e: KeyboardEvent) => {
    if (edit) return;
    const i = sel ? rows.findIndex((r) => r.path === sel.path) : -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (n) setSel(n);
    } else if (e.key === 'ArrowRight' && sel?.isDir) {
      setCollapsed((c) => new Set([...c].filter((x) => x !== sel.path)));
    } else if (e.key === 'ArrowLeft' && sel?.isDir) {
      setCollapsed((c) => new Set(c).add(sel.path));
    } else if (e.key === 'Enter' && sel) {
      e.preventDefault();
      if (sel.isDir)
        setCollapsed((c) =>
          c.has(sel.path)
            ? new Set([...c].filter((x) => x !== sel.path))
            : new Set(c).add(sel.path),
        );
      else {
        const f = byPath.get(sel.path);
        if (f) ops.open(f.id);
      }
    } else if (e.key === 'F2' && sel) {
      e.preventDefault();
      startRename(sel.path, sel.isDir);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
      e.preventDefault();
      ops.remove(sel.path, sel.isDir);
    }
  };

  // Drag and drop
  const onDragStart = (e: DragEvent, path: string, isDir: boolean) => {
    drag.current = { path, isDir };
    e.dataTransfer.setData('text/plain', path);
    e.dataTransfer.effectAllowed = 'move';
  };
  const dropOn = (e: DragEvent, dir: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDrop(null);
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.isDir && (dir === d.path || dir.startsWith(d.path + '/'))) return;
    if (dirname(d.path) === dir) return;
    const m = ops.move(d.path, join(dir, basename(d.path)), d.isDir);
    if (m) setErr(m);
  };
  const overDir = (e: DragEvent, dir: string) => {
    if (!drag.current) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (drop !== dir) setDrop(dir);
  };

  const editRow = (depth: number, e: Edit) => (
    <div className="sx-row sx-edit" style={{ paddingLeft: 8 + depth * 14 }} key="__edit">
      <span className="sx-ico">
        <SxI name={e.kind === 'folder' || e.isDir ? 'folder' : 'file'} size={14} />
      </span>
      <input
        autoFocus
        className="sx-edit-in"
        aria-label={
          e.kind === 'rename'
            ? 'New name'
            : e.kind === 'folder'
              ? 'New folder name'
              : 'New file name'
        }
        aria-invalid={!!err || !!check(e)}
        value={e.value}
        placeholder={e.kind === 'folder' ? 'folder' : 'name.star'}
        spellCheck={false}
        onChange={(ev) => {
          const n = { ...e, value: ev.target.value };
          setEdit(n);
          setErr(check(n));
        }}
        onKeyDown={(ev) => {
          ev.stopPropagation();
          if (ev.key === 'Enter') commit();
          else if (ev.key === 'Escape') cancel();
        }}
        onFocus={(ev) => {
          if (e.kind === 'rename') {
            const dot = ev.currentTarget.value.lastIndexOf('.');
            ev.currentTarget.setSelectionRange(
              0,
              e.isDir || dot < 0 ? ev.currentTarget.value.length : dot,
            );
          }
        }}
        onBlur={() => (finished.current ? undefined : edit && !check(edit) ? commit() : cancel())}
      />
    </div>
  );

  const renderNodes = (nodes: TreeNode[], depth: number, parent: string) => {
    const out: React.ReactNode[] = [];
    for (const n of nodes) {
      const isSel = sel?.path === n.path;
      if (edit?.kind === 'rename' && edit.target === n.path) {
        out.push(editRow(depth, edit));
        if (n.kind === 'dir' && !collapsed.has(n.path))
          out.push(...renderNodes(n.children, depth + 1, n.path));
        continue;
      }
      if (n.kind === 'dir') {
        const open = !collapsed.has(n.path);
        out.push(
          <div
            key={'d:' + n.path}
            role="treeitem"
            aria-expanded={open}
            aria-selected={isSel}
            className={`sx-row ${isSel ? 'sel' : ''} ${drop === n.path ? 'drop' : ''}`}
            style={{ paddingLeft: 8 + depth * 14 }}
            draggable
            onDragStart={(e) => onDragStart(e, n.path, true)}
            onDragOver={(e) => overDir(e, n.path)}
            onDragLeave={() => setDrop((d) => (d === n.path ? null : d))}
            onDrop={(e) => dropOn(e, n.path)}
            onClick={() => {
              setSel({ path: n.path, isDir: true });
              setCollapsed((c) =>
                c.has(n.path)
                  ? new Set([...c].filter((x) => x !== n.path))
                  : new Set(c).add(n.path),
              );
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setSel({ path: n.path, isDir: true });
              setMenu({ x: e.clientX, y: e.clientY, path: n.path, isDir: true });
            }}
          >
            <span className="sx-chev">
              <SxI name={open ? 'chevD' : 'chevR'} size={12} />
            </span>
            <span className="sx-ico dir">
              <SxI name={open ? 'folderOpen' : 'folder'} size={15} />
            </span>
            <span className="sx-name">{n.name}</span>
          </div>,
        );
        if (open) {
          if (edit && edit.kind !== 'rename' && edit.dir === n.path)
            out.push(editRow(depth + 1, edit));
          out.push(...renderNodes(n.children, depth + 1, n.path));
        }
      } else {
        const f = byPath.get(n.path)!;
        out.push(
          <div
            key={'f:' + f.id}
            role="treeitem"
            aria-selected={isSel}
            data-path={n.path}
            className={`sx-row ${isSel ? 'sel' : ''} ${f.id === activeId ? 'active' : ''}`}
            style={{ paddingLeft: 8 + depth * 14 + 16 }}
            draggable
            onDragStart={(e) => onDragStart(e, n.path, false)}
            onClick={() => {
              setSel({ path: n.path, isDir: false });
              ops.open(f.id);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setSel({ path: n.path, isDir: false });
              setMenu({ x: e.clientX, y: e.clientY, path: n.path, isDir: false });
            }}
          >
            <span className="sx-ico">
              <SxI name="fileCode" size={15} />
            </span>
            <span className="sx-name">{n.name}</span>
            {n.path === ENTRY && (
              <span className="sx-entry" title="Entry point: the engine starts here">
                <SxI name="play" size={9} /> entry
              </span>
            )}
            {f.broken && (
              <span className="sx-broken" title="Can't be decrypted">
                !
              </span>
            )}
            {f.dirty && <span className="sx-dot" title="Unsaved changes" />}
          </div>,
        );
      }
    }
    if (edit && edit.kind !== 'rename' && edit.dir === parent && parent === '')
      out.push(editRow(depth, edit));
    return out;
  };

  return (
    <div className="sx-tree" aria-label="Files">
      <div className="sx-tree-head">
        <span className="sx-tree-title">Files</span>
        <span className="spacer" />
        <button
          type="button"
          className="sx-iconbtn"
          title="New file"
          aria-label="New file"
          onClick={() => startNew('file', targetDir())}
        >
          <SxI name="fileNew" size={15} />
        </button>
        <button
          type="button"
          className="sx-iconbtn"
          title="New folder"
          aria-label="New folder"
          onClick={() => startNew('folder', targetDir())}
        >
          <SxI name="folderNew" size={15} />
        </button>
      </div>
      <div
        ref={root}
        role="tree"
        tabIndex={0}
        aria-label="Project files"
        className={`sx-tree-body ${drop === '' ? 'drop' : ''}`}
        onKeyDown={onKey}
        onDragOver={(e) => overDir(e, '')}
        onDragLeave={() => setDrop((d) => (d === '' ? null : d))}
        onDrop={(e) => dropOn(e, '')}
        onClick={(e) => e.target === e.currentTarget && setSel(null)}
        onContextMenu={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
            setMenu({ x: e.clientX, y: e.clientY, path: '', isDir: true });
          }
        }}
      >
        {renderNodes(tree, 0, '')}
        {err && (
          <p className="sx-tree-err" role="alert">
            {err}
          </p>
        )}
      </div>

      {menu && (
        <div
          className="sx-menu"
          style={{ left: menu.x, top: menu.y }}
          role="menu"
          onPointerDown={(e) => e.stopPropagation()}
        >
          {menu.isDir && (
            <>
              <button
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  startNew('file', menu.path);
                }}
              >
                New file
              </button>
              <button
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  startNew('folder', menu.path);
                }}
              >
                New folder
              </button>
            </>
          )}
          {menu.path && (
            <>
              {!menu.isDir && (
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    const f = byPath.get(menu.path);
                    if (f) ops.open(f.id);
                  }}
                >
                  Open
                </button>
              )}
              <button
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  startRename(menu.path, menu.isDir);
                }}
              >
                Rename <kbd>F2</kbd>
              </button>
              <button
                role="menuitem"
                className="danger"
                onClick={() => {
                  setMenu(null);
                  ops.remove(menu.path, menu.isDir);
                }}
              >
                Delete <kbd>Del</kbd>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
