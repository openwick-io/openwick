import { SourceTag } from './DataSourceSearch';
import { useState } from 'react';
import { describeCondition } from '../alerts/evaluate';
import { notifyPermission, requestNotifyPermission } from '../alerts/notify';
import type { AlertsState } from '../alerts/store';
import type { Alert } from '../alerts/types';
import { backgroundStore } from '../alerts/background';
import { displaySymbol } from '../data';
import { AlertsCloudCard, BackgroundAlerts } from './BackgroundAlerts';
import { Icon } from './icons';
import { Panel } from './Sidebar';
import { IconButton } from './ui';

const STATUS_LABEL: Record<Alert['status'], string> = {
  active: 'Active',
  paused: 'Paused',
  fired: 'Triggered',
  expired: 'Expired',
};

function ago(t: number): string {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/** Right sidebar tab: list of alerts (edit / pause / delete) and the log of fired alerts. */
export function AlertsPanel(p: {
  state: AlertsState;
  onNew(): void;
  onEdit(a: Alert): void;
  onToggle(a: Alert): void;
  onDelete(a: Alert): void;
  onClearHistory(): void;
  onSymbol(s: string): void;
}) {
  const [perm, setPerm] = useState(notifyPermission());
  const { alerts, history } = p.state;
  return (
    <Panel
      title="Alerts"
      actions={
        <IconButton
          icon="plus"
          label="Create alert"
          testId="alert-new"
          onClick={p.onNew}
          size={16}
          tipSide="left"
        />
      }
    >
      <div className="alert-panel" data-testid="alerts-panel">
        <BackgroundAlerts />

        {alerts.length === 0 ? (
          <div className="empty alert-empty">
            <Icon name="bell" size={22} />
            <p>No alerts yet.</p>
            <button type="button" className="btn primary small" onClick={p.onNew}>
              Create alert
            </button>
          </div>
        ) : (
          <ul className="alert-list">
            {alerts.map((a) => (
              <li key={a.id} className={`alert-row ${a.status}`} data-testid={`alert-row-${a.id}`}>
                <div className="alert-main">
                  <button
                    type="button"
                    className="link alert-sym"
                    onClick={() => p.onSymbol(a.symbol)}
                  >
                    {displaySymbol(a.symbol)}
                    <SourceTag id={a.symbol} />
                  </button>
                  <span className="alert-cond">{describeCondition(a)}</span>
                  <small className="alert-meta">
                    <span className={`alert-status ${a.status}`}>{STATUS_LABEL[a.status]}</span>
                    {' · '}
                    {a.frequency === 'once'
                      ? 'once'
                      : a.frequency === 'every'
                        ? 'every time'
                        : 'bar close'}
                    {a.fireCount > 0 && ` · fired ${a.fireCount}×`}
                    {a.expiresAt &&
                      a.status === 'active' &&
                      ` · expires ${new Date(a.expiresAt).toLocaleString()}`}
                  </small>
                  {a.message && <small className="alert-msg">{a.message}</small>}
                </div>
                <div className="alert-actions">
                  <IconButton
                    icon={a.status === 'active' ? 'eye' : 'eyeOff'}
                    label={a.status === 'active' ? 'Pause alert' : 'Resume alert'}
                    testId={`alert-toggle-${a.id}`}
                    onClick={() => p.onToggle(a)}
                    size={15}
                    tipSide="left"
                  />
                  <IconButton
                    icon="pencil"
                    label="Edit alert"
                    testId={`alert-edit-${a.id}`}
                    onClick={() => p.onEdit(a)}
                    size={15}
                    tipSide="left"
                  />
                  <IconButton
                    icon="trash"
                    label="Delete alert"
                    testId={`alert-delete-${a.id}`}
                    onClick={() => p.onDelete(a)}
                    size={15}
                    tipSide="left"
                  />
                </div>
              </li>
            ))}
          </ul>
        )}

        {!backgroundStore.supported && perm === 'default' && (
          <button
            type="button"
            className="btn small block"
            data-testid="alert-enable-notifications"
            onClick={() => void requestNotifyPermission().then(setPerm)}
          >
            Enable desktop notifications
          </button>
        )}
        {!backgroundStore.supported && perm === 'denied' && (
          <p className="muted alert-note">
            Notifications are blocked in the browser settings. Toasts and sound still work.
          </p>
        )}

        <AlertsCloudCard />

        <div className="alert-log-head">
          <h4>History</h4>
          {history.length > 0 && (
            <button
              type="button"
              className="link"
              data-testid="alert-clear-history"
              onClick={p.onClearHistory}
            >
              Clear
            </button>
          )}
        </div>
        {history.length === 0 ? (
          <p className="muted alert-note">Fired alerts show up here.</p>
        ) : (
          <ul className="alert-log" data-testid="alert-history">
            {history.map((f) => (
              <li key={f.id} data-testid={`alert-history-${f.id}`}>
                <b>{displaySymbol(f.symbol)}</b>
                <SourceTag id={f.symbol} /> <span>{f.text}</span>
                {f.message && <small> · {f.message}</small>}
                <small className="alert-time">{ago(f.time)}</small>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
