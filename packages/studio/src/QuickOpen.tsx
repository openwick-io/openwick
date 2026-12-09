import { useEffect, useMemo, useRef, useState } from 'react';
import { SxI } from './icons';

/** Subsequence match with a small score: consecutive and basename matches rank higher. */
export function fuzzy(q: string, path: string): number {
  if (!q) return 1;
  const s = path.toLowerCase();
  const n = q.toLowerCase();
  let i = 0;
  let score = 0;
  let last = -2;
  const base = s.lastIndexOf('/') + 1;
  for (let k = 0; k < s.length && i < n.length; k++) {
    if (s[k] === n[i]) {
      score += k === last + 1 ? 3 : 1;
      if (k >= base) score += 1;
      last = k;
      i++;
    }
  }
  return i === n.length ? score - path.length * 0.01 : 0;
}

export function QuickOpen({
  paths,
  onPick,
  onClose,
}: {
  paths: string[];
  onPick: (path: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const list = useMemo(
    () =>
      paths
        .map((p) => ({ p, s: fuzzy(q, p) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s)
        .map((x) => x.p),
    [paths, q],
  );
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => setI(0), [q]);
  useEffect(() => {
    ref.current?.children[i]?.scrollIntoView({ block: 'nearest' });
  }, [i]);
  return (
    <div className="sx-qo-root" onMouseDown={onClose}>
      <div
        className="sx-qo"
        role="dialog"
        aria-label="Quick open"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="sx-qo-in">
          <SxI name="search" size={15} />
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="sx-qo-list"
            aria-label="Go to file"
            placeholder="Go to file…"
            value={q}
            spellCheck={false}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setI((x) => Math.min(list.length - 1, x + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setI((x) => Math.max(0, x - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                if (list[i]) onPick(list[i]);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              }
            }}
          />
        </div>
        <ul ref={ref} id="sx-qo-list" role="listbox">
          {list.length === 0 && <li className="none">No matching files</li>}
          {list.map((p, k) => (
            <li
              key={p}
              role="option"
              aria-selected={k === i}
              className={k === i ? 'on' : ''}
              onMouseEnter={() => setI(k)}
              onClick={() => onPick(p)}
            >
              <SxI name="fileCode" size={14} />
              <b>{p.slice(p.lastIndexOf('/') + 1)}</b>
              <span className="muted small">
                {p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
