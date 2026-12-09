import { useRef, type KeyboardEvent } from 'react';
import { resolveKind, type EditorDraft } from '../scripts/draft';
import { LIBRARY_README_URL } from '../scripts/library-url';
import type { MyScript } from '../scripts/types';
import type { ScriptRun } from '../state/useScripts';
import { Icon } from './icons';

export function EditorPanel(p: {
  draft: EditorDraft;
  mine: MyScript[];
  onChartRun: ScriptRun | undefined;
  onChart: boolean;
  onChange(patch: Partial<EditorDraft>): void;
  onRun(): void;
  onSave(): void;
  onNew(): void;
  onOpen(id: string): void;
}) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const { draft, onChartRun: run } = p;
  const lineCount = draft.source.split('\n').length;
  const errLine = run?.status === 'error' ? (run.error?.line ?? null) : null;

  const onKey = (e: KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === 'Enter') {
      e.preventDefault();
      p.onRun();
    } else if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      p.onSave();
    }
  };

  const onTab = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    const el = e.currentTarget;
    const { selectionStart: a, selectionEnd: b, value } = el;
    if (e.shiftKey) {
      const ls = value.lastIndexOf('\n', a - 1) + 1;
      const m = /^ {1,4}/.exec(value.slice(ls));
      if (m) {
        el.setRangeText('', ls, ls + m[0].length, 'preserve');
        el.setSelectionRange(Math.max(ls, a - m[0].length), Math.max(ls, b - m[0].length));
        p.onChange({ source: el.value, saved: false });
      }
      return;
    }
    el.setRangeText('    ', a, b, 'end');
    p.onChange({ source: el.value, saved: false });
  };

  const status = (() => {
    if (!p.onChart)
      return (
        <span className="ed-status muted" data-testid="editor-status">
          Not on the chart yet.
        </span>
      );
    if (!run || run.status === 'running')
      return (
        <span className="ed-status muted" data-testid="editor-status">
          Running…
        </span>
      );
    if (run.status === 'error')
      return (
        <span className="ed-status err" role="alert" data-testid="editor-status">
          {run.error?.line ? `Line ${run.error.line}: ` : ''}
          {run.error?.message}
        </span>
      );
    const r = run.result;
    return (
      <span className="ed-status ok" data-testid="editor-status">
        Ran on {r?.bars ?? 0} bars in {r?.duration_ms ?? 0} ms · {r?.plots.length ?? 0} plots
        {r?.signals.length ? ` · ${r.signals.length} signals` : ''}
        {r?.logs.length ? ` · print: ${r.logs.slice(-2).join(' | ')}` : ''}
      </span>
    );
  })();

  return (
    <div className="editor" onKeyDown={onKey}>
      <div className="ed-bar">
        <input
          className="ed-name"
          value={draft.name}
          placeholder="Script name"
          maxLength={120}
          aria-label="Script name"
          onChange={(e) => p.onChange({ name: e.target.value, saved: false })}
        />
        <label className="ed-kind">
          <span>Kind</span>
          <select
            value={draft.kind}
            onChange={(e) =>
              p.onChange({ kind: e.target.value as EditorDraft['kind'], saved: false })
            }
            aria-label="Script kind"
          >
            <option value="auto">
              Auto ({resolveKind({ kind: 'auto', source: draft.source })})
            </option>
            <option value="indicator">Indicator</option>
            <option value="strategy">Strategy</option>
          </select>
        </label>
        {p.mine.length > 0 && (
          <select
            className="ed-open"
            value=""
            aria-label="Open one of my scripts"
            onChange={(e) => e.target.value && p.onOpen(e.target.value)}
          >
            <option value="">Open…</option>
            {p.mine.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="btn small" data-testid="editor-new" onClick={p.onNew}>
          New
        </button>
        <button
          type="button"
          className="btn small"
          data-testid="editor-save"
          onClick={p.onSave}
          data-tip="Save"
          data-tip-desc="Keep this script in My scripts."
          data-tip-key="Ctrl+S"
          data-tip-side="top"
        >
          {draft.saved ? 'Saved ✓' : 'Save'}
        </button>
        <button
          type="button"
          className="btn small primary"
          data-testid="editor-run"
          onClick={p.onRun}
          data-tip={p.onChart ? 'Update chart' : 'Add to chart'}
          data-tip-desc="Run the script on this chart."
          data-tip-key="Ctrl+Enter"
          data-tip-side="top"
        >
          {p.onChart ? 'Update chart' : 'Add to chart'}
        </button>
        <span className="spacer" />
        <a className="ed-share" href={LIBRARY_README_URL} target="_blank" rel="noreferrer">
          Share it with the community <Icon name="external" size={12} />
        </a>
      </div>
      <div className="ed-main">
        <div className="ed-gutter" ref={gutter} aria-hidden="true">
          {Array.from({ length: lineCount }, (_, i) => (
            <div key={i} className={errLine === i + 1 ? 'err' : ''}>
              {i + 1}
            </div>
          ))}
        </div>
        <textarea
          ref={ta}
          className="ed-code"
          value={draft.source}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          wrap="off"
          aria-label="Script source"
          data-testid="editor-source"
          onChange={(e) => p.onChange({ source: e.target.value, saved: false })}
          onKeyDown={onTab}
          onScroll={(e) => {
            if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
          }}
        />
      </div>
      {status}
    </div>
  );
}
