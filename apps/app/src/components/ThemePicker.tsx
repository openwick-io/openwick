import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ThemeError,
  getTheme,
  installTheme,
  listThemes,
  removeTheme,
  themeSource,
  useThemeRevision,
  DEFAULT_THEME_ID,
} from '../theme';
import {
  THEMES_README_URL,
  getThemeCatalogue,
  loadBundledThemes,
  parseIndex,
  type Swatch,
  type ThemeEntry,
} from '../theme/catalogue';
import type { ThemeBase } from '../theme/format';
import { filterGroups, themeSections, type ThemeGroup, type ThemeItem } from '../theme/sections';
import { Icon } from './icons';

/** Closes of the mock chart, as heights in a 44 high box; a double-width card shows all of them. */
const CLOSES = [13, 17, 14, 21, 27, 23, 31, 28, 36, 33, 27, 30, 23, 19, 25, 22, 29, 34, 31, 38];
const STEP = 10.5;
const NARROW = 9;
const x = (i: number) => 8 + i * STEP;
const AVERAGE = CLOSES.map((_, i) => {
  const last = CLOSES.slice(Math.max(0, i - 3), i + 1);
  return `${x(i)},${44 - last.reduce((sum, v) => sum + v, 0) / last.length}`;
});

function Preview({ swatch, wide = false }: { swatch: Swatch; wide?: boolean }) {
  const closes = wide ? CLOSES : CLOSES.slice(0, NARROW);
  return (
    <span className="theme-preview" style={{ background: swatch.bg }} aria-hidden="true">
      <span className="theme-preview-panel" style={{ background: swatch.surface }}>
        <span className="theme-preview-text" style={{ background: swatch.text }} />
        <span className="theme-preview-accent" style={{ background: swatch.accent }} />
        <svg viewBox={`0 0 ${x(closes.length - 1) + 8} 44`} preserveAspectRatio="xMidYMax meet">
          {closes.map((close, i) => {
            const open = closes[i - 1] ?? 9;
            const color = close > open ? swatch.up : swatch.down;
            const top = Math.max(open, close);
            const bottom = Math.min(open, close);
            return (
              <g key={i} fill={color} stroke={color}>
                <line x1={x(i)} x2={x(i)} y1={44 - top - 3} y2={44 - bottom + 3} />
                <rect x={x(i) - 3} width={6} y={44 - top} height={top - bottom} stroke="none" />
              </g>
            );
          })}
          <polyline
            points={AVERAGE.slice(0, closes.length).join(' ')}
            fill="none"
            stroke={swatch.accent}
            strokeWidth={1.3}
          />
        </svg>
      </span>
    </span>
  );
}

const message = (e: unknown) =>
  e instanceof ThemeError
    ? e.problems.slice(0, 3).join('; ') + (e.problems.length > 3 ? '; …' : '')
    : e instanceof Error
      ? e.message
      : String(e);

interface CardProps {
  group: ThemeGroup;
  active: string;
  busy: string | null;
  onPick(item: ThemeItem): void;
  onUpdate(item: ThemeItem): void;
  onRemove?(item: ThemeItem): void;
}

const Check = () => (
  <span className="theme-check">
    <Icon name="check" size={12} />
  </span>
);

/** A theme, or a double-width card with one button per variant. */
function ThemeCard({ group, active, busy, onPick, onUpdate, onRemove }: CardProps) {
  const [hovered, setHovered] = useState<string | null>(null);
  const find = (id: string | null) => group.items.find((i) => i.item.id === id)?.item;
  const chosen = find(active);
  const shown = find(hovered) ?? chosen ?? (group.items[0] as ThemeGroup['items'][number]).item;
  const stale = group.items.find((i) => i.item.update)?.item;
  const family = group.items.length > 1;
  const pressed = (item: ThemeItem) => ({
    'aria-pressed': item.id === active,
    'data-testid': `theme-${item.id}`,
    'data-tip': item.description || undefined,
    disabled: busy !== null,
    onClick: () => onPick(item),
  });
  return (
    <div className={`theme-cell${family ? ' wide' : ''}`}>
      {family ? (
        <div
          className={`theme-card${chosen ? ' active' : ''}`}
          role="group"
          aria-label={group.name}
          onPointerLeave={() => setHovered(null)}
        >
          {/* a bigger target for the variant it shows; the variants below are the real buttons */}
          <span className="theme-preview-hit" onClick={() => busy === null && onPick(shown)}>
            <Preview swatch={shown.swatch} wide />
          </span>
          <span className="theme-foot">
            <span className="theme-name">{group.name}</span>
            <span className="theme-variants">
              {group.items.map(({ item, label }) => (
                <button
                  key={item.id}
                  type="button"
                  aria-label={item.name}
                  onPointerEnter={() => setHovered(item.id)}
                  {...pressed(item)}
                >
                  {label}
                </button>
              ))}
            </span>
          </span>
        </div>
      ) : (
        <button
          type="button"
          className={`theme-card${chosen ? ' active' : ''}`}
          aria-label={shown.name}
          {...pressed(shown)}
        >
          <Preview swatch={shown.swatch} />
          <span className="theme-foot">
            <span className="theme-name">{busy === shown.id ? 'Loading…' : shown.name}</span>
          </span>
        </button>
      )}
      {chosen && <Check />}
      {stale && (
        <button
          type="button"
          className="theme-update"
          aria-label={`Update ${stale.name}`}
          disabled={busy !== null}
          onClick={() => onUpdate(stale)}
        >
          Update
        </button>
      )}
      {onRemove && (
        <button
          type="button"
          className="theme-remove"
          aria-label={`Remove ${shown.name}`}
          data-tip="Remove"
          onClick={() => onRemove(shown)}
        >
          <Icon name="trash" size={14} />
        </button>
      )}
    </div>
  );
}

const BASES: { label: string; value: ThemeBase | undefined }[] = [
  { label: 'All', value: undefined },
  { label: 'Dark', value: 'dark' },
  { label: 'Light', value: 'light' },
];

/** Settings → Appearance: every theme in one fixed order, and "Import theme". */
export function ThemePicker(p: { theme: string; onTheme(id: string): void }) {
  const revision = useThemeRevision();
  const active = getTheme(p.theme).meta.id; // an unavailable id shows as the default theme
  const [entries, setEntries] = useState<ThemeEntry[]>([]);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [base, setBase] = useState<ThemeBase | undefined>();
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    let loaded = false;
    // The bundled list shows at once, so the grid does not grow when the catalogue arrives.
    loadBundledThemes().then(
      (s) => live && !loaded && setEntries(parseIndex(s.index)),
      () => undefined,
    );
    getThemeCatalogue().then(
      (c) => {
        if (!live) return;
        loaded = true;
        setEntries(c.entries);
        setOffline(!c.live);
      },
      () => undefined, // neither the CDN nor the bundled copy: only the installed themes are shown
    );
    return () => {
      live = false;
    };
  }, []);

  const sections = useMemo(
    () =>
      themeSections(
        listThemes().map((theme) => ({ theme, source: themeSource(theme.meta.id) })),
        entries,
      ),
    // `revision` stands for the installed themes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, revision],
  );

  const download = async (item: ThemeItem) => {
    if (busy) return;
    setBusy(item.id);
    setError(null);
    try {
      const catalogue = await getThemeCatalogue();
      const entry = catalogue.entries.find((e) => e.id === item.id);
      if (!entry) throw new Error('it is no longer in the catalogue');
      installTheme(await catalogue.download(entry), 'catalogue');
      p.onTheme(entry.id);
    } catch (e) {
      setError(`${item.name} could not be loaded: ${message(e)}`);
    } finally {
      setBusy(null);
    }
  };
  const pick = (item: ThemeItem) => {
    setError(null);
    if (item.installed) p.onTheme(item.id);
    else void download(item);
  };
  const remove = (item: ThemeItem) => {
    if (active === item.id) p.onTheme(DEFAULT_THEME_ID);
    removeTheme(item.id);
  };

  const importFile = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    try {
      p.onTheme(installTheme(await f.text(), 'file').theme.meta.id);
      setQuery('');
      setBase(undefined);
    } catch (e) {
      setError(`${f.name} is not a usable theme: ${message(e)}`);
    }
  };

  const shown = [
    { title: 'Your themes', groups: filterGroups(sections.own, query, base), own: true },
    { title: 'Dark', groups: filterGroups(sections.dark, query, base), own: false },
    { title: 'Light', groups: filterGroups(sections.light, query, base), own: false },
  ].filter((s) => s.groups.length > 0);

  return (
    <div className="themes" data-testid="themes">
      <div className="theme-tools">
        <div className="seg" role="group" aria-label="Show themes">
          {BASES.map((b) => (
            <button
              key={b.label}
              type="button"
              className={base === b.value ? 'active' : ''}
              aria-pressed={base === b.value}
              aria-label={`${b.label} themes`}
              onClick={() => setBase(b.value)}
            >
              {b.label}
            </button>
          ))}
        </div>
        <label className="theme-search">
          <Icon name="search" size={14} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search themes"
            aria-label="Search themes"
            spellCheck={false}
          />
        </label>
        <input
          ref={file}
          type="file"
          accept=".toml"
          hidden
          data-testid="theme-file"
          onChange={(e) => {
            void importFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <button type="button" className="btn small" onClick={() => file.current?.click()}>
          Import theme…
        </button>
      </div>

      {error && (
        <p className="theme-error" role="alert">
          {error}
        </p>
      )}

      {shown.map((s) => (
        <section key={s.title} className="theme-section" aria-label={s.title}>
          <h5>{s.title}</h5>
          <div className="theme-grid">
            {s.groups.map((group) => (
              <ThemeCard
                key={group.name}
                group={group}
                active={active}
                busy={busy}
                onPick={pick}
                onUpdate={(item) => void download(item)}
                onRemove={s.own ? remove : undefined}
              />
            ))}
          </div>
        </section>
      ))}
      {shown.length === 0 && <p className="muted">No theme matches.</p>}

      <p className="fine">
        {offline && 'Offline: showing the themes that came with the app. '}A theme is one small text
        file.{' '}
        <a href={THEMES_README_URL} target="_blank" rel="noreferrer">
          Make your own
        </a>
      </p>
    </div>
  );
}
