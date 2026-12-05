import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { prefixAt, suggest, userNames, type Completion } from '../studio/builtins';
import { ENTRY, sortedPaths, type Diagnostic, type Files } from '../studio/project';
import { tokenize, type Token } from '../studio/tokenizer';

const LH = 18; // line height in px (matches .studio-ed CSS)
const PAD = 8;

/** Insert text through the browser's edit history (keeps native undo). */
function insertText(ta: HTMLTextAreaElement, start: number, end: number, text: string) {
  ta.focus();
  ta.setSelectionRange(start, end);
  if (!document.execCommand('insertText', false, text)) {
    ta.setRangeText(text, start, end, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

/** Split a line's tokens so [col, col+len) gets the extra class. */
function withRange(toks: Token[], col: number, len: number): (Token & { err?: boolean })[] {
  const out: (Token & { err?: boolean })[] = [];
  const end = col + len;
  for (const t of toks) {
    const tEnd = t.start + t.text.length;
    if (tEnd <= col || t.start >= end) {
      out.push(t);
      continue;
    }
    const a = Math.max(col, t.start) - t.start;
    const b = Math.min(end, tEnd) - t.start;
    if (a > 0) out.push({ ...t, text: t.text.slice(0, a) });
    out.push({ ...t, text: t.text.slice(a, b), start: t.start + a, err: true });
    if (b < t.text.length) out.push({ ...t, text: t.text.slice(b), start: t.start + b });
  }
  return out;
}

export interface StudioEditorProps {
  files: Files;
  active: string;
  diagnostics: Diagnostic[];
  onChange(path: string, src: string): void;
  onSelect(path: string): void;
  onAdd(path: string): string | null;
  onDelete(path: string): void;
  onRun(): void;
}

export function StudioEditor(p: StudioEditorProps) {
  const src = p.files[p.active] ?? '';
  const taRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const [cw, setCw] = useState(7.2);
  const [caret, setCaret] = useState(0);
  const [ac, setAc] = useState<{ items: Completion[]; index: number; start: number } | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [addErr, setAddErr] = useState<string | null>(null);
  const goto = useRef<{ file: string; line: number; col: number } | null>(null);

  useLayoutEffect(() => {
    const w = measureRef.current?.getBoundingClientRect().width;
    if (w) setCw(w / 20);
  }, []);
  useEffect(() => {
    // fonts load late: re-measure once they are in
    void document.fonts?.ready.then(() => {
      const w = measureRef.current?.getBoundingClientRect().width;
      if (w) setCw(w / 20);
    });
  }, []);

  const lines = useMemo(() => tokenize(src), [src]);
  const mine = p.diagnostics.filter((d) => d.file === p.active);
  const errLines = new Map(mine.map((d) => [d.line, d]));
  const names = useMemo(() => userNames(Object.values(p.files)), [p.files]);

  const jump = useCallback((line: number, col: number) => {
    const ta = taRef.current;
    if (!ta) return;
    const ls = ta.value.split('\n');
    let off = 0;
    for (let i = 0; i < Math.min(line - 1, ls.length - 1); i++) off += (ls[i] as string).length + 1;
    off += Math.max(0, col - 1);
    ta.focus();
    ta.setSelectionRange(off, off);
    scrollRef.current?.scrollTo({ top: Math.max(0, (line - 4) * LH), behavior: 'auto' });
    setCaret(off);
  }, []);
  useEffect(() => {
    const g = goto.current;
    if (g && g.file === p.active) {
      goto.current = null;
      jump(g.line, g.col);
    }
  }, [p.active, jump]);

  const refreshAc = (value: string, pos: number, force = false) => {
    const pf = prefixAt(value, pos);
    if (!pf || (!force && pf.prefix.length < 2)) return setAc(null);
    const items = suggest(pf.prefix, names);
    setAc(items.length ? { items, index: 0, start: pf.start } : null);
  };

  const accept = (c: Completion) => {
    const ta = taRef.current;
    if (!ta || !ac) return;
    const raw = c.insert ?? c.label;
    const at = raw.indexOf('$0');
    const text = raw.replace('$0', '');
    const end = ta.selectionStart;
    // keep the line's indentation for multi-line snippets
    const lineStart = ta.value.lastIndexOf('\n', ac.start - 1) + 1;
    const indent = /^[ \t]*/.exec(ta.value.slice(lineStart, ac.start))?.[0] ?? '';
    const body = text.split('\n').join('\n' + indent);
    const at2 = at === -1 ? -1 : at + (text.slice(0, at).split('\n').length - 1) * indent.length;
    insertText(ta, ac.start, end, body);
    if (at2 !== -1) ta.setSelectionRange(ac.start + at2, ac.start + at2);
    setAc(null);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      p.onRun();
      return;
    }
    if (ac) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const d = e.key === 'ArrowDown' ? 1 : -1;
        setAc({ ...ac, index: (ac.index + d + ac.items.length) % ac.items.length });
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        accept(ac.items[ac.index] as Completion);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setAc(null);
        return;
      }
    }
    if (e.ctrlKey && e.code === 'Space') {
      e.preventDefault();
      refreshAc(ta.value, ta.selectionStart, true);
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey) {
        const ls = ta.value.lastIndexOf('\n', ta.selectionStart - 1) + 1;
        const m = /^ {1,4}/.exec(ta.value.slice(ls));
        if (m) insertText(ta, ls, ls + m[0].length, '');
      } else insertText(ta, ta.selectionStart, ta.selectionEnd, '    ');
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const ls = ta.value.lastIndexOf('\n', ta.selectionStart - 1) + 1;
      const before = ta.value.slice(ls, ta.selectionStart);
      const indent = /^[ \t]*/.exec(before)?.[0] ?? '';
      const more = /:\s*(#.*)?$/.test(before) ? '    ' : '';
      insertText(ta, ta.selectionStart, ta.selectionEnd, '\n' + indent + more);
    }
  };

  const addSubmit = () => {
    if (adding === null) return;
    const name = adding.trim().endsWith('.star') ? adding.trim() : `${adding.trim()}.star`;
    const err = p.onAdd(name);
    if (err) setAddErr(err);
    else {
      setAdding(null);
      setAddErr(null);
    }
  };

  const caretLine = src.slice(0, caret).split('\n').length - 1;
  const caretCol = caret - (src.lastIndexOf('\n', caret - 1) + 1);
  const paths = sortedPaths(p.files);

  return (
    <div className="studio-ed" data-testid="studio-editor">
      <div className="studio-files" role="tablist" aria-label="Project files">
        {paths.map((f) => (
          <span key={f} className={`studio-file${f === p.active ? ' active' : ''}`}>
            <button
              type="button"
              role="tab"
              aria-selected={f === p.active}
              data-testid={`studio-file-${f}`}
              onClick={() => p.onSelect(f)}
            >
              {f}
              {p.diagnostics.some((d) => d.file === f) && <i className="studio-dot" />}
            </button>
            {f !== ENTRY && (
              <button
                type="button"
                className="studio-file-x"
                aria-label={`Delete ${f}`}
                data-testid={`studio-file-delete-${f}`}
                onClick={() => {
                  if (window.confirm(`Delete ${f}?`)) p.onDelete(f);
                }}
              >
                ×
              </button>
            )}
          </span>
        ))}
        {adding === null ? (
          <button
            type="button"
            className="studio-file-add"
            data-testid="studio-file-add"
            aria-label="Add a file"
            data-tip="Add a file (load it from main.star)"
            onClick={() => setAdding('lib/')}
          >
            +
          </button>
        ) : (
          <span className="studio-file-new">
            <input
              autoFocus
              value={adding}
              data-testid="studio-file-new-input"
              aria-label="New file path"
              placeholder="lib/name.star"
              onChange={(e) => {
                setAdding(e.target.value);
                setAddErr(null);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') addSubmit();
                else if (e.key === 'Escape') setAdding(null);
              }}
            />
            {addErr && <em className="studio-file-err">{addErr}</em>}
          </span>
        )}
      </div>
      <div className="studio-ed-main">
        <div className="studio-gutter-col" aria-hidden="true">
          <div className="studio-gutter" ref={gutterRef}>
            {lines.map((_, i) => (
              <div
                key={i}
                className={`studio-ln${errLines.has(i + 1) ? ' err' : ''}${i === caretLine ? ' cur' : ''}`}
              >
                {i + 1}
              </div>
            ))}
          </div>
        </div>
        <div
          className="studio-ed-scroll"
          ref={scrollRef}
          onScroll={(e) => {
            if (gutterRef.current)
              gutterRef.current.style.transform = `translateY(${-e.currentTarget.scrollTop}px)`;
          }}
        >
          <div className="studio-ed-grid">
            <div className="studio-code">
              <pre className="studio-hl" aria-hidden="true">
                {lines.map((toks, i) => {
                  const d = errLines.get(i + 1);
                  const shown = d ? withRange(toks, d.column - 1, d.length) : toks;
                  return (
                    <div key={i} className={`studio-line${i === caretLine ? ' cur' : ''}`}>
                      {shown.length === 0
                        ? '​'
                        : shown.map((t, k) => (
                            <span
                              key={k}
                              className={`tk-${t.type}${(t as { err?: boolean }).err ? ' tk-err' : ''}`}
                            >
                              {t.text}
                            </span>
                          ))}
                    </div>
                  );
                })}
              </pre>
              <textarea
                ref={taRef}
                className="studio-ta"
                data-testid="studio-source"
                aria-label={`Source of ${p.active}`}
                value={src}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                wrap="off"
                onChange={(e) => {
                  p.onChange(p.active, e.target.value);
                  setCaret(e.target.selectionStart);
                  refreshAc(e.target.value, e.target.selectionStart);
                }}
                onKeyDown={onKeyDown}
                onKeyUp={(e) => {
                  if (e.key.startsWith('Arrow') && !ac) setCaret(e.currentTarget.selectionStart);
                }}
                onClick={(e) => {
                  setCaret(e.currentTarget.selectionStart);
                  setAc(null);
                }}
                onBlur={() => setTimeout(() => setAc(null), 120)}
              />
              {ac && (
                <div
                  className="studio-ac"
                  data-testid="studio-autocomplete"
                  role="listbox"
                  style={{
                    top: PAD + src.slice(0, ac.start).split('\n').length * LH,
                    left: PAD + (ac.start - (src.lastIndexOf('\n', ac.start - 1) + 1)) * cw,
                  }}
                >
                  {ac.items.map((c, i) => (
                    <div
                      key={c.label}
                      role="option"
                      aria-selected={i === ac.index}
                      data-testid={`studio-ac-${c.label}`}
                      className={`studio-ac-item${i === ac.index ? ' sel' : ''}`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        accept(c);
                      }}
                      onMouseEnter={() => setAc({ ...ac, index: i })}
                    >
                      <b
                        className={`tk-${c.kind === 'input' ? 'input' : c.kind === 'keyword' ? 'keyword' : 'builtin'}`}
                      >
                        {c.label}
                      </b>
                      <span className="muted">{c.detail}</span>
                    </div>
                  ))}
                  {ac.items[ac.index]?.doc && (
                    <div className="studio-ac-doc">{ac.items[ac.index]?.doc}</div>
                  )}
                </div>
              )}
            </div>
          </div>
          <span className="studio-measure" ref={measureRef} aria-hidden="true">
            MMMMMMMMMMMMMMMMMMMM
          </span>
        </div>
      </div>
      <div className="studio-status">
        <span className="num">
          Ln {caretLine + 1}, Col {caretCol + 1}
        </span>
        <span className="muted">{lines.length} lines</span>
        <span className="spacer" />
        <span className="muted">Ctrl+Enter run · Ctrl+Space complete</span>
      </div>
      <div className="studio-problems" data-testid="studio-diagnostics" aria-live="polite">
        {p.diagnostics.length === 0 ? (
          <span className="studio-ok" data-testid="studio-diagnostics-ok">
            No problems
          </span>
        ) : (
          p.diagnostics.map((d, i) => (
            <button
              key={i}
              type="button"
              className="studio-problem"
              data-testid="studio-diagnostic"
              onClick={() => {
                if (d.file !== p.active) {
                  goto.current = { file: d.file, line: d.line, col: d.column };
                  p.onSelect(d.file);
                } else jump(d.line, d.column);
              }}
            >
              <b className="down">{d.file}</b>
              <span className="num">
                {d.line}:{d.column}
              </span>
              <span>{d.message}</span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
