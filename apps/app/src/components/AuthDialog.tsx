import { useEffect, useState } from 'react';
import { isTauri } from '../data/tauri';
import type { AuthSession, AuthState } from '../market/auth';
import { Icon } from './icons';
import { Modal } from './ui';

/**
 * The one Connect dialog: one button that opens Openwick's own sign-in page (it offers the providers), plus device code and API token. All state lives in the AuthSession;
 * this component only renders it. Closing it cancels a pending sign-in.
 */
export function AuthDialog({
  session,
  state,
  platformUrl,
  embedded,
  onClose,
}: {
  session: AuthSession;
  state: AuthState;
  platformUrl: string;
  embedded: boolean;
  onClose(): void;
}) {
  const [view, setView] = useState<'choose' | 'token'>('choose');
  const [token, setToken] = useState('');
  const [remember, setRemember] = useState(false);
  const web = !isTauri() && !embedded;
  const busy = state.status === 'signing-in';
  const close = () => {
    session.cancel();
    onClose();
  };
  useEffect(() => {
    if (state.status === 'signed-in') onClose();
    // onClose identity changes each render in the parent; closing once per sign-in is what we want
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.status]);

  const connect = () => void session.signIn({ kind: 'provider' }, { remember });

  return (
    <Modal title="Connect to Openwick" onClose={close} width={400}>
      <div className="auth-dialog" data-testid="auth-dialog">
        {state.device && busy ? (
          <div className="auth-device" data-testid="auth-device-panel">
            <p className="muted">
              On any device, open{' '}
              <a
                href={state.device.verificationUriComplete ?? state.device.verificationUri}
                target="_blank"
                rel="noreferrer"
                data-testid="auth-device-link"
              >
                {state.device.verificationUri.replace(/^https?:\/\//, '')}
              </a>{' '}
              and enter this code:
            </p>
            <div className="auth-code" data-testid="auth-device-code" aria-label="Device code">
              {state.device.userCode}
            </div>
            <p className="fine">Waiting for you to approve. This window updates by itself.</p>
            <div className="row-end">
              <button type="button" className="btn" onClick={() => session.cancel()}>
                Cancel
              </button>
            </div>
          </div>
        ) : view === 'token' ? (
          <form
            className="form-grid"
            onSubmit={(e) => {
              e.preventDefault();
              void session.signIn({ kind: 'token', token });
            }}
          >
            <p className="muted">
              Paste an API token created at <code>Dashboard → API tokens</code> on the website.
            </p>
            <label className="field col">
              <span>API token</span>
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="owk_…"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                data-testid="auth-token-input"
              />
            </label>
            <p className="fine">
              {isTauri()
                ? 'Stored in your operating system keychain.'
                : 'Warning: stored in this browser’s local storage, readable by any script on this page. Prefer the Connect to Openwick button.'}
            </p>
            <div className="row-end">
              <button type="button" className="btn" onClick={() => setView('choose')}>
                Back
              </button>
              <button
                type="submit"
                className="btn primary"
                disabled={busy || !token.trim()}
                data-testid="auth-token-submit"
              >
                {busy ? 'Checking…' : 'Connect'}
              </button>
            </div>
          </form>
        ) : (
          <>
            <p className="muted">
              Sign in to buy and subscribe to marketplace scripts and to receive their signals.
              Charting, drawing, scripts and backtests work without an account.
            </p>
            <div className="auth-actions">
              <button
                type="button"
                className="auth-provider primary"
                onClick={connect}
                disabled={busy}
                data-testid="auth-connect-openwick"
              >
                {busy ? 'Waiting for sign-in…' : 'Connect to Openwick'}
              </button>
            </div>
            {web && (
              <label className="auth-remember">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  data-testid="auth-remember"
                />
                <span>Keep me signed in on this browser</span>
              </label>
            )}
            {busy && state.waiting === 'browser' && (
              <p className="fine" data-testid="auth-waiting">
                {isTauri()
                  ? 'Finish signing in in your browser, then come back here. '
                  : 'Redirecting to the sign-in page… '}
                <button type="button" className="linklike" onClick={() => session.cancel()}>
                  Cancel
                </button>
              </p>
            )}
            <div className="auth-alt">
              <button
                type="button"
                className="linklike"
                onClick={() => void session.signIn({ kind: 'device' })}
                disabled={busy}
                data-testid="auth-device"
              >
                Sign in on another device
              </button>
              <button
                type="button"
                className="linklike"
                onClick={() => setView('token')}
                disabled={busy}
                data-testid="auth-token"
              >
                <Icon name="link" size={14} /> Use an API token
              </button>
            </div>
          </>
        )}
        {state.error && (
          <p className="error-text" role="alert" data-testid="auth-error">
            {state.error}
          </p>
        )}
        <p className="fine auth-platform">
          Platform: <code>{platformUrl || 'this site'}</code>
        </p>
      </div>
    </Modal>
  );
}
