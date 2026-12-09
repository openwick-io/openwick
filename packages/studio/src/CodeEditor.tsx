import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode, RefObject } from 'react';
import {
  applyEdit,
  commentEdit,
  dedentEdit,
  enterEdit,
  highlightLine,
  lineModes,
  tabEdit,
} from './starlark';

export type CodeApi = {
  insert: (text: string) => void;
  focus: () => void;
  find: () => void;
  goto: (line: number, col?: number) => void;
};

/** All case-insensitive matches of `q` (capped so a one-letter query in a huge file stays cheap). */
function findAll(text: string, q: string): number[] {
  if (!q) return [];
  const out: number[] = [];
  const hay = text.toLowerCase();
  const needle = q.toLowerCase();
  for (
    let i = hay.indexOf(needle);
    i >= 0 && out.length < 5000;
    i = hay.indexOf(needle, i + needle.length || 1)
  )
    out.push(i);
  return out;
}

const LINE_H = 13 * 1.65;
const PAD_Y = 14;
const PAD_X = 16;

let charWidth = 0;
/** Width of one monospace character in the editor font (measured once, after fonts load). */
function measureChar(el: HTMLElement): number {
  if (charWidth) return charWidth;
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return 7.8;
  ctx.font = getComputedStyle(el).font;
  const w = ctx.measureText('0'.repeat(100)).width / 100;
  if (w > 0 && document.fonts?.status === 'loaded') charWidth = w;
  return w || 7.8;
}

const Line = memo(function Line({ text, mode }: { text: string; mode: '' | '"""' | "'''" }) {
  return (
    <>
      {highlightLine(text, mode)}
      {'\n'}
    </>
  );
});

/**
 * Code editor: a transparent textarea laid over a highlighted `<pre>`. Both live in the same scroll container, so
 * they can never drift apart; the textarea is as tall as the highlighted text and the container does the scrolling.
 */
export function CodeEditor({
  value,
  onChange,
  errorLine,
  onSave,
  onRun,
  jump,
  apiRef,
  bar,
  status,
  label = 'Script source',
  onCursor,
  onQuickOpen,
  readOnly,
}: {
  value: string;
  onChange: (v: string) => void;
  errorLine?: number | null;
  onSave?: () => void;
  onRun?: () => void;
  /** Move the caret to a line (1-based); `n` makes repeated jumps to the same line fire again. */
  jump?: { line: number; n: number };
  apiRef?: RefObject<CodeApi | null>;
  bar?: ReactNode;
  status?: ReactNode;
  label?: string;
  /** Caret moved (1-based line and column). */
  onCursor?: (line: number, col: number) => void;
  /** Ctrl/Cmd+P pressed inside the editor. */
  onQuickOpen?: () => void;
  readOnly?: boolean;
}) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const free = useRef(false); // Escape pressed: the next Tab moves focus on instead of indenting
  const findInput = useRef<HTMLInputElement>(null);
  const [find, setFind] = useState<{ open: boolean; q: string; cur: number }>({
    open: false,
    q: '',
    cur: 0,
  });
  const matches = useMemo(
    () => (find.open ? findAll(value, find.q) : []),
    [find.open, find.q, value],
  );
  const curMatch = matches.length ? Math.min(find.cur, matches.length - 1) : -1;

  const lines = useMemo(() => value.split('\n'), [value]);
  const modes = useMemo(() => lineModes(lines), [lines]);
  const gutter = useMemo(
    () =>
      lines.map((_, i) =>
        i + 1 === errorLine ? (
          <div key={i} className="err" title="Error on this line">
            {i + 1}
          </div>
        ) : (
          <div key={i}>{i + 1}</div>
        ),
      ),
    [lines.length, errorLine], // eslint-disable-line react-hooks/exhaustive-deps
  );

  useEffect(() => {
    if (apiRef)
      apiRef.current = {
        focus: () => ta.current?.focus(),
        find: () => {},
        goto: () => {},
        insert: (text) => {
          const t = ta.current;
          if (!t) return;
          const a = t.selectionStart;
          const lineStartIdx = t.value.lastIndexOf('\n', a - 1) + 1;
          const indent = /^[ \t]*/.exec(t.value.slice(lineStartIdx, a))![0];
          const ins = text.replace(/\n/g, '\n' + indent);
          applyEdit(t, {
            from: a,
            to: t.selectionEnd,
            text: ins,
            selStart: a + ins.length,
            selEnd: a + ins.length,
          });
        },
      };
  }, [apiRef]);

  const scrollToLine = useCallback((ln: number) => {
    const b = body.current;
    if (!b) return;
    const top = PAD_Y + (ln - 1) * LINE_H;
    if (top < b.scrollTop + LINE_H || top > b.scrollTop + b.clientHeight - LINE_H * 2)
      b.scrollTop = Math.max(0, top - b.clientHeight / 3);
  }, []);

  const gotoLine = useCallback(
    (line: number, col = 1, focus = true) => {
      const t = ta.current;
      if (!t) return;
      const v = t.value.split('\n');
      const ln = Math.max(1, Math.min(line, v.length));
      let off = 0;
      for (let i = 0; i < ln - 1; i++) off += v[i]!.length + 1;
      if (focus) t.focus({ preventScroll: true });
      const c = Math.min(Math.max(col - 1, 0), v[ln - 1]!.length);
      t.setSelectionRange(off + (col > 1 ? c : 0), off + (col > 1 ? c : v[ln - 1]!.length));
      scrollToLine(ln);
    },
    [scrollToLine],
  );

  useEffect(() => {
    if (jump) gotoLine(jump.line);
  }, [jump?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  const lineOf = (text: string, idx: number) => {
    let n = 1;
    for (let i = text.indexOf('\n'); i >= 0 && i < idx; i = text.indexOf('\n', i + 1)) n++;
    return n;
  };

  // Select + reveal the current find match without stealing focus from the find box.
  useEffect(() => {
    const t = ta.current;
    if (!find.open || !t || curMatch < 0) return;
    scrollToLine(lineOf(t.value, matches[curMatch]!));
    if (document.activeElement === findInput.current) return;
  }, [curMatch, matches]); // eslint-disable-line react-hooks/exhaustive-deps

  const openFind = () => {
    const t = ta.current;
    const sel =
      t &&
      t.selectionStart !== t.selectionEnd &&
      !t.value.slice(t.selectionStart, t.selectionEnd).includes('\n')
        ? t.value.slice(t.selectionStart, t.selectionEnd)
        : null;
    setFind((f) => ({ open: true, q: sel ?? f.q, cur: 0 }));
    requestAnimationFrame(() => {
      findInput.current?.focus();
      findInput.current?.select();
    });
  };
  const closeFind = () => {
    setFind((f) => ({ ...f, open: false }));
    const t = ta.current;
    if (t && curMatch >= 0) {
      t.focus({ preventScroll: true });
      t.setSelectionRange(matches[curMatch]!, matches[curMatch]! + find.q.length);
    } else t?.focus({ preventScroll: true });
  };
  const step = (d: number) => {
    if (!matches.length) return;
    setFind((f) => ({ ...f, cur: (curMatch + d + matches.length) % matches.length }));
  };

  useEffect(() => {
    if (apiRef && apiRef.current) {
      apiRef.current.find = openFind;
      apiRef.current.goto = (l, c) => gotoLine(l, c);
    }
  }); // keep closures fresh

  /**
   * The line-number gutter is sticky inside the horizontally scrolling body, so the browser considers column 0
   * "visible" even when it sits under the gutter. After every caret move, scroll back so the caret clears it.
   */
  const keepCaretClear = () =>
    requestAnimationFrame(() => {
      const t = ta.current;
      const b = body.current;
      if (!t || !b) return;
      const pos = t.selectionDirection === 'backward' ? t.selectionStart : t.selectionEnd;
      const lineStart = t.value.lastIndexOf('\n', pos - 1) + 1;
      if (onCursor) onCursor(lineOf(t.value, pos), pos - lineStart + 1);
      const col = t.value.slice(lineStart, pos).replace(/\t/g, '    ').length;
      const caretX = PAD_X + col * measureChar(t);
      const margin = PAD_X + 2 * measureChar(t);
      if (caretX - margin < b.scrollLeft) b.scrollLeft = Math.max(0, caretX - margin);
    });

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const t = e.currentTarget;
    const mod = e.metaKey || e.ctrlKey;
    if (e.nativeEvent.isComposing) return;
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      onSave?.();
    } else if (mod && e.key === 'Enter') {
      e.preventDefault();
      onRun?.();
    } else if (mod && e.key.toLowerCase() === 'f' && !e.shiftKey) {
      e.preventDefault();
      openFind();
    } else if (mod && e.key.toLowerCase() === 'p' && onQuickOpen) {
      e.preventDefault();
      onQuickOpen();
    } else if (mod && e.key === '/') {
      e.preventDefault();
      applyEdit(t, commentEdit(t.value, t.selectionStart, t.selectionEnd));
    } else if (e.key === 'Tab' && !mod && !e.altKey) {
      if (free.current) {
        free.current = false;
        return;
      }
      e.preventDefault();
      applyEdit(
        t,
        e.shiftKey
          ? dedentEdit(t.value, t.selectionStart, t.selectionEnd)
          : tabEdit(t.value, t.selectionStart, t.selectionEnd),
      );
    } else if (e.key === 'Enter' && !mod && !e.altKey) {
      e.preventDefault();
      applyEdit(t, enterEdit(t.value, t.selectionStart, t.selectionEnd));
    } else if (e.key === 'Escape') {
      free.current = true;
    } else if (e.key !== 'Shift') {
      free.current = false;
    }
  };

  return (
    <div className="code-ed">
      {bar && <div className="code-bar">{bar}</div>}
      {find.open && (
        <div className="code-find" role="search">
          <input
            ref={findInput}
            className="code-find-in"
            aria-label="Find in file"
            placeholder="Find"
            value={find.q}
            spellCheck={false}
            onChange={(e) => setFind({ open: true, q: e.target.value, cur: 0 })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                step(e.shiftKey ? -1 : 1);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                closeFind();
              }
            }}
          />
          <span className="code-find-n num">
            {find.q ? (matches.length ? `${curMatch + 1} of ${matches.length}` : 'No results') : ''}
          </span>
          <button
            type="button"
            className="code-find-b"
            aria-label="Previous match (Shift+Enter)"
            title="Previous (Shift+Enter)"
            onClick={() => step(-1)}
          >
            ↑
          </button>
          <button
            type="button"
            className="code-find-b"
            aria-label="Next match (Enter)"
            title="Next (Enter)"
            onClick={() => step(1)}
          >
            ↓
          </button>
          <button
            type="button"
            className="code-find-b"
            aria-label="Close find (Esc)"
            title="Close (Esc)"
            onClick={closeFind}
          >
            ✕
          </button>
        </div>
      )}
      <div className="code-body" ref={body}>
        <div className="code-gutter" aria-hidden="true">
          {gutter}
        </div>
        <div className="code-layer">
          {errorLine ? (
            <div
              className="code-errline"
              aria-hidden="true"
              style={{ top: PAD_Y + (errorLine - 1) * LINE_H, height: LINE_H }}
            />
          ) : null}
          {matches.length > 0 && (
            <pre className="code-hl code-matches" aria-hidden="true">
              {renderMatches(value, matches, find.q.length, curMatch)}
            </pre>
          )}
          <pre className="code-hl" aria-hidden="true">
            {lines.map((l, i) => (
              <Line key={i} text={l} mode={modes[i]!} />
            ))}
          </pre>
          <textarea
            ref={ta}
            className="code-ta"
            value={value}
            aria-label={label}
            aria-describedby="code-keys"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            wrap="off"
            readOnly={readOnly}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            onKeyUp={keepCaretClear}
            onClick={keepCaretClear}
            onSelect={keepCaretClear}
            onBlur={() => (free.current = false)}
          />
        </div>
      </div>
      {status && <div className="code-status">{status}</div>}
    </div>
  );
}

/** Same text as the editor with every match wrapped in <mark>; drawn beneath the (transparent-background) code layer. */
function renderMatches(text: string, at: number[], len: number, cur: number) {
  const out: (string | React.JSX.Element)[] = [];
  let pos = 0;
  at.forEach((i, k) => {
    out.push(text.slice(pos, i));
    out.push(
      <mark key={k} className={k === cur ? 'cur' : undefined}>
        {text.slice(i, i + len)}
      </mark>,
    );
    pos = i + len;
  });
  out.push(text.slice(pos));
  return out;
}
