import { useEffect, useRef, useState } from 'react';
import {
  ThemeError,
  getTheme,
  installTheme,
  isBuiltinTheme,
  listThemes,
  removeTheme,
  themeSource,
  useThemeRevision,
  DEFAULT_THEME_ID,
} from '../theme';
import {
  THEMES_README_URL,
  getThemeCatalogue,
  type Swatch,
  type ThemeCatalogue,
  type ThemeEntry,
} from '../theme/catalogue';
import { Icon } from './icons';

/** Heights (%) of the bars in a card's mock chart; odd ones fall. */
const BARS = [38, 30, 52, 44, 66, 58, 84];

function Preview({ swatch }: { swatch: Swatch }) {
  return (
    <span className="theme-preview" style={{ background: swatch.bg }} aria-hidden="true">
      <span className="theme-preview-panel" style={{ background: swatch.surface }}>
        <span className="theme-preview-text" style={{ background: swatch.text }} />
        <span className="theme-preview-accent" style={{ background: swatch.accent }} />
        <span className="theme-preview-bars">
          {BARS.map((h, i) => (
            <span
              key={i}
              style={{ height: `${h}%`, background: i % 2 ? swatch.down : swatch.up }}
            />
          ))}
        </span>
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

/** Settings → Appearance: the installed themes, the themes repository and "Import theme". */
export function ThemePicker(p: { theme: string; onTheme(id: string): void }) {
  useThemeRevision();
  const active = getTheme(p.theme).meta.id; // an unavailable id shows as the default theme
  const [catalogue, setCatalogue] = useState<ThemeCatalogue | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    getThemeCatalogue().then(
      (c) => live && setCatalogue(c),
      () => undefined, // neither the CDN nor the bundled copy: only the installed themes are shown
    );
    return () => {
      live = false;
    };
  }, []);

  const mine = listThemes();
  const entries = catalogue?.entries ?? [];
  const more = entries.filter((e) => !mine.some((t) => t.meta.id === e.id));
  const update = (id: string) =>
    themeSource(id) === 'catalogue'
      ? entries.find((e) => e.id === id && e.version !== getTheme(id).meta.version)
      : undefined;

  const install = async (entry: ThemeEntry) => {
    if (!catalogue || busy) return;
    setBusy(entry.id);
    setError(null);
    try {
      installTheme(await catalogue.download(entry), 'catalogue');
      p.onTheme(entry.id);
    } catch (e) {
      setError(`${entry.name} could not be installed: ${message(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const importFile = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    try {
      p.onTheme(installTheme(await f.text(), 'file').theme.meta.id);
    } catch (e) {
      setError(`${f.name} is not a usable theme: ${message(e)}`);
    }
  };

  return (
    <div className="themes" data-testid="themes">
      <div className="theme-grid">
        {mine.map(({ meta, css }) => {
          const newer = update(meta.id);
          return (
            <div key={meta.id} className="theme-cell">
              <button
                type="button"
                className={`theme-card${active === meta.id ? ' active' : ''}`}
                aria-pressed={active === meta.id}
                data-testid={`theme-${meta.id}`}
                data-tip={meta.description}
                onClick={() => p.onTheme(meta.id)}
              >
                <Preview
                  swatch={{
                    bg: css['--bg'] as string,
                    surface: css['--surface'] as string,
                    text: css['--text'] as string,
                    accent: css['--accent'] as string,
                    up: css['--up'] as string,
                    down: css['--down'] as string,
                  }}
                />
                <span className="theme-name">{meta.name}</span>
              </button>
              {newer && (
                <button
                  type="button"
                  className="theme-update"
                  disabled={busy !== null}
                  onClick={() => void install(newer)}
                >
                  Update
                </button>
              )}
              {!isBuiltinTheme(meta.id) && (
                <button
                  type="button"
                  className="theme-remove"
                  aria-label={`Remove ${meta.name}`}
                  data-tip="Remove"
                  onClick={() => {
                    if (active === meta.id) p.onTheme(DEFAULT_THEME_ID);
                    removeTheme(meta.id);
                  }}
                >
                  <Icon name="close" size={12} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {more.length > 0 && (
        <>
          <div className="theme-more-head">
            <span>More themes</span>
            <a href={THEMES_README_URL} target="_blank" rel="noreferrer">
              openwick-themes
            </a>
          </div>
          <div className="theme-grid">
            {more.map((entry) => (
              <div key={entry.id} className="theme-cell">
                <button
                  type="button"
                  className="theme-card"
                  data-testid={`theme-get-${entry.id}`}
                  data-tip={entry.description}
                  disabled={busy !== null}
                  onClick={() => void install(entry)}
                >
                  <Preview swatch={entry.swatch} />
                  <span className="theme-name">
                    {busy === entry.id ? 'Installing…' : entry.name}
                  </span>
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      {error && (
        <p className="theme-error" role="alert">
          {error}
        </p>
      )}
      <div className="theme-actions">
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
        {catalogue && !catalogue.live && (
          <span className="muted">Offline: showing bundled themes</span>
        )}
      </div>
    </div>
  );
}
