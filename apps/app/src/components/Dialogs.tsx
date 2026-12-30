import { AgentSettings } from './AgentSettings';
import { useState, type ReactNode } from 'react';
import {
  SOURCES,
  getIndicator,
  sanitizeParams,
  type IndicatorDef,
  type Params,
} from '@openwick/indicators';
import type { ScriptStudyConfig, StudyConfig, ThemeName } from '../state/workspace';
import { ThemePicker } from './ThemePicker';
import { DEFAULT_LIBRARY_URL } from '../scripts/library-url';
import { coerceParams, paramFields } from '../scripts/params';
import type { ParamValue } from '../scripts/types';
import { DEFAULT_SITE_URL } from '../market';
import type { User } from '../market/types';
import { AlertsCloudCard, BackgroundAlerts } from './BackgroundAlerts';
import { initials } from './TopBar';
import { Modal, Switch } from './ui';
import { version as APP_VERSION } from '../../package.json';

const SOURCE_URL = 'https://github.com/openwick-io/openwick';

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

const SETTINGS_SECTIONS = [
  'Appearance',
  'Chart',
  'Alerts',
  'AI agents',
  'Account',
  'Advanced',
  'About',
] as const;
type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export function SettingsDialog(p: {
  theme: ThemeName;
  showVolume: boolean;
  embedded: boolean;
  mock: boolean;
  /** Who is signed in. */
  user: User | null;
  /** Account sync (nothing while there is none). */
  sync: ReactNode;
  platformUrl: string;
  /** Returns false when the URL is invalid. */
  onPlatformUrl(url: string): boolean;
  onOpenAuth(): void;
  focusMarket: boolean;
  focusAgents: boolean;
  libraryUrl: string;
  libraryUrlLocked: boolean;
  onLibraryUrl(url: string): void;
  onTheme(t: ThemeName): void;
  onVolume(v: boolean): void;
  onDisconnect(): void;
  onClose(): void;
}) {
  const [section, setSection] = useState<SettingsSection>(
    p.focusMarket ? 'Account' : p.focusAgents ? 'AI agents' : 'Appearance',
  );
  const [platform, setPlatform] = useState(p.platformUrl);
  const [platformError, setPlatformError] = useState(false);
  const [libUrl, setLibUrl] = useState(p.libraryUrl);
  return (
    <Modal title="Settings" onClose={p.onClose} width={780}>
      <div className="settings settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          {SETTINGS_SECTIONS.map((name) => (
            <button
              key={name}
              type="button"
              className={section === name ? 'active' : ''}
              aria-current={section === name ? 'page' : undefined}
              onClick={() => setSection(name)}
            >
              {name}
            </button>
          ))}
        </nav>
        <div className="settings-page" key={section}>
          {section === 'Appearance' && <ThemePicker theme={p.theme} onTheme={p.onTheme} />}
          {section === 'Chart' && (
            <section>
              <label className="field">
                <span>Volume histogram</span>
                <Switch checked={p.showVolume} onChange={p.onVolume} label="Show volume" />
              </label>
            </section>
          )}
          {section === 'Alerts' && (
            <section>
              <BackgroundAlerts />
              <AlertsCloudCard />
            </section>
          )}
          {section === 'AI agents' && (
            <section>
              <AgentSettings />
            </section>
          )}
          {section === 'Account' && (
            <section className={p.focusMarket ? 'highlight' : ''}>
              <h4>Openwick account</h4>
              {p.mock ? (
                <p className="muted">
                  Using the built-in mock marketplace (?mockmarket=1). Nothing leaves your machine.
                </p>
              ) : p.embedded ? (
                <p className="muted">
                  Running inside openwick.io: your website session is used automatically. Sign in on
                  the website to see your subscriptions.
                </p>
              ) : p.user ? (
                <>
                  <div className="account-row">
                    <span className="avatar">{initials(p.user.display_name)}</span>
                    <span className="account-who">
                      <b>{p.user.display_name}</b>
                      <small>{p.user.email}</small>
                    </span>
                    <button type="button" className="btn danger" onClick={p.onDisconnect}>
                      Sign out
                    </button>
                  </div>
                  {p.platformUrl !== DEFAULT_SITE_URL && <p className="fine">{p.platformUrl}</p>}
                  {p.sync}
                </>
              ) : (
                <>
                  <p className="muted">
                    For account sync and the marketplace. Charts work without an account.
                  </p>
                  <button type="button" className="btn primary" onClick={p.onOpenAuth}>
                    Sign in
                  </button>
                </>
              )}
            </section>
          )}
          {section === 'Advanced' && (
            <section>
              <label className="field col">
                <span>Platform URL</span>
                <input
                  value={platform}
                  onChange={(e) => {
                    setPlatform(e.target.value);
                    setPlatformError(false);
                  }}
                  onBlur={() => setPlatformError(!p.onPlatformUrl(platform))}
                  placeholder={DEFAULT_SITE_URL}
                  disabled={p.embedded || p.mock}
                  spellCheck={false}
                  data-testid="settings-platform-url"
                />
              </label>
              {platformError && <p className="error-text">Enter a valid http(s) URL.</p>}
              <p className="fine">
                The Openwick platform used for sign-in and the marketplace. Change it only for a
                self-hosted or local development platform. Leave empty for {DEFAULT_SITE_URL}.
              </p>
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
          )}
          {section === 'About' && (
            <section>
              <p className="muted">
                Openwick is free and open source (AGPL-3.0).{' '}
                <a href={SOURCE_URL} target="_blank" rel="noreferrer">
                  Source code
                </a>
              </p>
              <p className="muted">Market data: Binance public API. Times in UTC.</p>
              <p className="muted" data-testid="app-version">
                Version {APP_VERSION}
              </p>
            </section>
          )}
        </div>
      </div>
    </Modal>
  );
}
