import { useState } from 'react';
import {
  SOURCES,
  getIndicator,
  sanitizeParams,
  type IndicatorDef,
  type Params,
} from '@openwick/indicators';
import type { ScriptStudyConfig, StudyConfig, ThemeName } from '../state/workspace';
import { DEFAULT_LIBRARY_URL } from '../scripts/library-url';
import { coerceParams, paramFields } from '../scripts/params';
import type { ParamValue } from '../scripts/types';
import { DEFAULT_SITE_URL, isValidToken, type MarketConnection } from '../market';
import { Icon } from './icons';
import { Modal, Switch } from './ui';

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

/** Settings for a library/user script: the form is generated from its param schema. */
export function ScriptSettingsDialog({
  study,
  onSave,
  onClose,
}: {
  study: ScriptStudyConfig;
  onSave(s: ScriptStudyConfig): void;
  onClose(): void;
}) {
  const fields = paramFields(study.schema);
  const [values, setValues] = useState<Record<string, ParamValue>>({ ...study.params });
  const [visible, setVisible] = useState(study.visible);
  const save = () => onSave({ ...study, params: coerceParams(study.schema, values), visible });
  return (
    <Modal
      title={`${study.name} settings`}
      onClose={onClose}
      width={400}
      footer={
        <>
          <button
            type="button"
            className="btn"
            onClick={() => setValues(coerceParams(study.schema, undefined))}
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
        {fields.length === 0 && <p className="muted">This script has no parameters.</p>}
        {fields.map((f) => (
          <label key={f.name} className="field">
            <span>{f.label}</span>
            {f.control === 'bool' ? (
              <Switch
                checked={values[f.name] === true}
                onChange={(v) => setValues({ ...values, [f.name]: v })}
                label={f.label}
              />
            ) : f.control === 'text' ? (
              <input
                className="text-input"
                value={String(values[f.name] ?? f.default)}
                onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
              />
            ) : (
              <input
                type="number"
                step={f.step}
                value={String(values[f.name] ?? f.default)}
                onChange={(e) =>
                  setValues({
                    ...values,
                    [f.name]: e.target.value === '' ? NaN : Number(e.target.value),
                  })
                }
              />
            )}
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
  libraryUrl: string;
  libraryUrlLocked: boolean;
  onLibraryUrl(url: string): void;
  onTheme(t: ThemeName): void;
  onVolume(v: boolean): void;
  onConnect(c: MarketConnection): Promise<string | null>;
  onDisconnect(): void;
  onClose(): void;
}) {
  const [siteUrl, setSiteUrl] = useState(p.connection?.siteUrl ?? DEFAULT_SITE_URL);
  const [token, setToken] = useState('');
  const [libUrl, setLibUrl] = useState(p.libraryUrl);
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
          <h4>Advanced</h4>
          <label className="field col">
            <span>Library URL</span>
            <input
              value={libUrl}
              onChange={(e) => setLibUrl(e.target.value)}
              onBlur={() => p.onLibraryUrl(libUrl.trim())}
              placeholder={DEFAULT_LIBRARY_URL}
              disabled={p.libraryUrlLocked}
              spellCheck={false}
            />
          </label>
          <p className="fine">
            {p.libraryUrlLocked
              ? 'Set by ?library= in the address bar for this session.'
              : 'Where free indicators and strategies are downloaded from. Leave empty for the default. Scripts are verified against the catalogue checksums before they run.'}
          </p>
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
