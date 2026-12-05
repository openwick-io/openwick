import { useEffect, useState } from 'react';
import { isTauri } from '../data/tauri';
import type { AuthSession, AuthState, Provider } from '../market/auth';
import { Icon } from './icons';
import { Modal } from './ui';

/** Simple monochrome marks (currentColor). Own drawings, not the providers' official artwork. */
function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d="M12 4.5a7.5 7.5 0 1 0 7.3 9.3H12v-3.4h11.1c.1.5.2 1.1.2 1.7A11.3 11.3 0 1 1 12 .7c3 0 5.6 1.1 7.6 2.9l-2.7 2.6A7.5 7.5 0 0 0 12 4.5Z" />
    </svg>
  );
}
function GitHubMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}

/**
 * The one Connect dialog: Google, GitHub, device code, API token. All state lives in the AuthSession;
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

  const provider = (p: Provider) =>
    void session.signIn({ kind: 'provider', provider: p }, { remember });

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
                : 'Warning: stored in this browser’s local storage, readable by any script on this page. Prefer signing in with Google or GitHub.'}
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
                className="auth-provider"
                onClick={() => provider('google')}
                disabled={busy}
                data-testid="auth-google"
              >
                <GoogleMark />
                Continue with Google
              </button>
              <button
                type="button"
                className="auth-provider"
                onClick={() => provider('github')}
                disabled={busy}
                data-testid="auth-github"
              >
                <GitHubMark />
                Continue with GitHub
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
