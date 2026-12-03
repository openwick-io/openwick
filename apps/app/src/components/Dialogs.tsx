import { useMemo, useState } from 'react';
import {
  INDICATORS,
  SOURCES,
  getIndicator,
  sanitizeParams,
  type IndicatorDef,
  type IndicatorId,
  type Params,
} from '@openwick/indicators';
import type { StudyConfig, ThemeName } from '../state/workspace';
import { DEFAULT_SITE_URL, isValidToken, type MarketConnection } from '../market';
import { Icon } from './icons';
import { Modal, Switch } from './ui';

const CATEGORIES = ['All', 'Trend', 'Momentum', 'Volatility', 'Volume'] as const;

export function IndicatorsDialog({
  onAdd,
  onClose,
  marketplaceUrl,
}: {
  onAdd(id: IndicatorId): void;
  onClose(): void;
  marketplaceUrl: string;
}) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<(typeof CATEGORIES)[number]>('All');
  const list = useMemo(() => {
    const query = q.trim().toLowerCase();
    return INDICATORS.filter(
      (d) =>
        (cat === 'All' || d.category === cat) &&
        (!query ||
          d.name.toLowerCase().includes(query) ||
          d.shortName.toLowerCase().includes(query) ||
          d.description.toLowerCase().includes(query)),
    );
  }, [q, cat]);
  return (
    <Modal title="Indicators" onClose={onClose} width={620}>
      <div className="search-field big">
        <Icon name="search" size={18} />
        <input
          placeholder="Search indicators"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && list[0]) onAdd(list[0].id);
          }}
          aria-label="Search indicators"
        />
      </div>
      <div className="ind-layout">
        <aside className="ind-cats">
          <div className="ind-cats-title">Built-in (open source)</div>
          {CATEGORIES.map((c) => (
            <button
              type="button"
              key={c}
              className={c === cat ? 'active' : ''}
              onClick={() => setCat(c)}
            >
              {c}
            </button>
          ))}
          <div className="ind-cats-title">Marketplace</div>
          <a href={marketplaceUrl} target="_blank" rel="noreferrer">
            Browse <Icon name="external" size={13} />
          </a>
        </aside>
        <ul className="ind-list">
          {list.map((d) => (
            <li key={d.id}>
              <button type="button" onClick={() => onAdd(d.id)}>
                <span className="ind-name">
                  <b>{d.name}</b>
                  <small>{d.description}</small>
                </span>
                <span className="ind-tag">{d.pane === 'price' ? 'overlay' : 'pane'}</span>
                <Icon name="plus" size={16} />
              </button>
            </li>
          ))}
          {list.length === 0 && <p className="empty">No indicator matches “{q}”.</p>}
        </ul>
      </div>
    </Modal>
  );
}

export function StudySettingsDialog({
  study,
  onSave,
  onClose,
}: {
  study: StudyConfig;
  onSave(s: StudyConfig): void;
  onClose(): void;
}) {
  const def = getIndicator(study.type) as IndicatorDef;
  const [params, setParams] = useState<Params>({ ...study.params });
  const [colors, setColors] = useState<Record<string, string>>({ ...study.colors });
  const [visible, setVisible] = useState(study.visible);
  const save = () => onSave({ ...study, params: sanitizeParams(def, params), colors, visible });
  return (
    <Modal
      title={`${def.name} settings`}
      onClose={onClose}
      width={400}
      footer={
        <>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setParams(sanitizeParams(def, {}));
              setColors({});
            }}
          >
            Defaults
          </button>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={save}>
            Apply
          </button>
        </>
      }
    >
      <form
        className="form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <h4>Inputs</h4>
        {def.inputs.length === 0 && <p className="muted">This indicator has no inputs.</p>}
        {def.inputs.map((inp) => (
          <label key={inp.key} className="field">
            <span>{inp.label}</span>
            {inp.type === 'source' ? (
              <select
                value={String(params[inp.key] ?? inp.default)}
                onChange={(e) => setParams({ ...params, [inp.key]: e.target.value })}
              >
                {SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="number"
                min={inp.min}
                max={inp.max}
                step={inp.step ?? (inp.type === 'int' ? 1 : 0.1)}
                value={String(params[inp.key] ?? inp.default)}
                onChange={(e) => setParams({ ...params, [inp.key]: Number(e.target.value) })}
              />
            )}
          </label>
        ))}
        <h4>Style</h4>
        {def.outputs.map((o) => (
          <label key={o.key} className="field">
            <span>{o.label}</span>
            <span className="color-field">
              <input
                type="color"
                value={colors[o.key] ?? o.color}
                onChange={(e) => setColors({ ...colors, [o.key]: e.target.value })}
                aria-label={`${o.label} colour`}
              />
              <code>{colors[o.key] ?? o.color}</code>
            </span>
          </label>
        ))}
        <label className="field">
          <span>Visible</span>
          <Switch checked={visible} onChange={setVisible} label="Visible" />
        </label>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export function TextDialog({
  initial,
  onSave,
  onClose,
}: {
  initial: string;
  onSave(text: string): void;
  onClose(): void;
}) {
  const [text, setText] = useState(initial);
  return (
    <Modal
      title="Text note"
      onClose={onClose}
      width={380}
      footer={
        <>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={() => onSave(text)}>
            Save
          </button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(text);
        }}
      >
        <input
          className="wide"
          maxLength={200}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Your note"
          aria-label="Note text"
        />
      </form>
    </Modal>
  );
}

export function SettingsDialog(p: {
  theme: ThemeName;
  showVolume: boolean;
  embedded: boolean;
  mock: boolean;
  connection: MarketConnection | null;
  focusMarket: boolean;
  onTheme(t: ThemeName): void;
  onVolume(v: boolean): void;
  onConnect(c: MarketConnection): Promise<string | null>;
  onDisconnect(): void;
  onClose(): void;
}) {
  const [siteUrl, setSiteUrl] = useState(p.connection?.siteUrl ?? DEFAULT_SITE_URL);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connect = async () => {
    setError(null);
    if (!/^https?:\/\/[^\s/]+/.test(siteUrl.trim())) return setError('Enter a valid http(s) URL.');
    if (!isValidToken(token.trim())) return setError('API tokens start with “owk_”.');
    setBusy(true);
    const err = await p.onConnect({ siteUrl: siteUrl.trim(), token: token.trim() });
    setBusy(false);
    if (err) setError(err);
    else setToken('');
  };
  return (
    <Modal title="Settings" onClose={p.onClose} width={480}>
      <div className="settings">
        <section>
          <h4>Appearance</h4>
          <div className="field">
            <span>Theme</span>
            <div className="seg">
              <button
                type="button"
                className={p.theme === 'dark' ? 'active' : ''}
                onClick={() => p.onTheme('dark')}
              >
                <Icon name="moon" size={15} /> Dark
              </button>
              <button
                type="button"
                className={p.theme === 'light' ? 'active' : ''}
                onClick={() => p.onTheme('light')}
              >
                <Icon name="sun" size={15} /> Light
              </button>
            </div>
          </div>
          <label className="field">
            <span>Volume histogram</span>
            <Switch checked={p.showVolume} onChange={p.onVolume} label="Show volume" />
          </label>
        </section>
        <section className={p.focusMarket ? 'highlight' : ''}>
          <h4>Connect marketplace</h4>
          {p.mock ? (
            <p className="muted">
              Using the built-in mock marketplace (?mockmarket=1). Nothing leaves your machine.
            </p>
          ) : p.embedded ? (
            <p className="muted">
              Running inside openwick.io: your website session is used automatically. Sign in on the
              website to see your subscriptions.
            </p>
          ) : p.connection ? (
            <>
              <p className="muted">
                Connected to <b>{p.connection.siteUrl}</b> with an API token (
                {p.connection.token.slice(0, 8)}…).
              </p>
              <button type="button" className="btn danger" onClick={p.onDisconnect}>
                Disconnect
              </button>
            </>
          ) : (
            <form
              className="form-grid"
              onSubmit={(e) => {
                e.preventDefault();
                void connect();
              }}
            >
              <p className="muted">
                Optional. Create a token with the <code>signals:read</code> scope on the website
                under Dashboard → API tokens, then paste it here.
              </p>
              <label className="field col">
                <span>Website URL</span>
                <input
                  value={siteUrl}
                  onChange={(e) => setSiteUrl(e.target.value)}
                  spellCheck={false}
                />
              </label>
              <label className="field col">
                <span>API token</span>
                <input
                  type="password"
                  autoComplete="off"
                  placeholder="owk_…"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  spellCheck={false}
                />
              </label>
              {error && <p className="error-text">{error}</p>}
              <p className="fine">
                The token is stored in this app's local storage on this device and only sent to the
                website URL above as an <code>Authorization</code> header.
              </p>
              <div className="row-end">
                <button type="submit" className="btn primary" disabled={busy}>
                  {busy ? 'Connecting…' : 'Connect'}
                </button>
              </div>
            </form>
          )}
        </section>
        <section>
          <h4>About</h4>
          <p className="muted">
            Openwick is free and open source (Apache-2.0). Market data: Binance public API. Times in
            UTC.
          </p>
        </section>
      </div>
    </Modal>
  );
}
