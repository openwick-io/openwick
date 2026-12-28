import { backgroundStore, useBackground } from '../alerts/background';
import { Switch } from './ui';

export const ALERTS_CLOUD_URL = 'https://openwick.io/alerts';
const DOWNLOAD_URL = 'https://openwick.io/download';

/** The "keep running in the background" switch, shared by the Alerts tab and Settings → Alerts. */
export function BackgroundAlerts() {
  const bg = useBackground();
  if (!backgroundStore.supported)
    return (
      <p className="muted alert-note" data-testid="alert-background-unsupported">
        Alerts run on this device while Openwick is open. The{' '}
        <a href={DOWNLOAD_URL} target="_blank" rel="noreferrer">
          desktop app
        </a>{' '}
        can keep them running in the background.
      </p>
    );
  return (
    <div className="alert-background" data-testid="alert-background">
      <label className="field">
        <span>Run in the background</span>
        <Switch
          checked={bg.enabled}
          onChange={(v) => void backgroundStore.set(v)}
          label="Run alerts in the background"
        />
      </label>
      <p className="muted alert-note">
        {bg.enabled
          ? 'Closing the window keeps Openwick in the system tray and your alerts running, as long as this computer is on and awake. Open it again from the tray icon or by starting Openwick.'
          : 'Off: alerts stop when you close the window.'}
      </p>
      {bg.error && (
        <p className="error-text" role="alert">
          Background alerts are not available: {bg.error}.
        </p>
      )}
    </div>
  );
}

/** Pointer to the planned hosted alerts. The waitlist form is on the website. */
export function AlertsCloudCard() {
  return (
    <div className="alert-cloud" data-testid="alert-cloud">
      <b>
        Alerts when your device is off <span className="alert-soon">Coming soon</span>
      </b>
      <p className="muted alert-note">
        Our servers watch the price and message you on Telegram, by email or by webhook. Planned
        price: €5 a month. Alerts on your own device stay free.
      </p>
      <a
        className="btn small"
        href={ALERTS_CLOUD_URL}
        target="_blank"
        rel="noreferrer"
        data-testid="alert-cloud-waitlist"
      >
        Join the waitlist
      </a>
    </div>
  );
}
