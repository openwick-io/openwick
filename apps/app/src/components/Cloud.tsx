import type { ReactNode } from 'react';
import type { CloudStatus } from '../cloud/status';
import { Icon } from './icons';

const ICON = {
  off: 'cloudOff',
  ok: 'cloudCheck',
  busy: 'cloudSync',
  problem: 'cloudAlert',
} as const;

export function CloudIcon({ kind, size }: { kind: CloudStatus['kind']; size?: number }) {
  return (
    <span className={`cloud-icon ${kind}`}>
      <Icon name={ICON[kind]} size={size} />
    </span>
  );
}

/** Small button of the main view: shows how the cloud is doing and opens the account settings. */
export function CloudButton({ status, onClick }: { status: CloudStatus | null; onClick(): void }) {
  if (!status) return null;
  return (
    <button
      type="button"
      className="icon-btn cloud-btn"
      onClick={onClick}
      aria-label={status.text}
      data-tip={status.text}
      data-testid="cloud-button"
      data-state={status.kind}
    >
      <CloudIcon kind={status.kind} size={18} />
    </button>
  );
}

/** Settings: one part of the cloud with its state, one line about it and the one button that makes sense now. */
export function CloudCard(p: {
  status: CloudStatus;
  line: string;
  button?: ReactNode;
  /** Questions for the user. */
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <div className="set-card">
      <div className="set-row" role="status" data-testid={p.testId} data-state={p.status.kind}>
        <CloudIcon kind={p.status.kind} size={26} />
        <SetText title={p.status.text}>{p.line}</SetText>
        {p.button}
      </div>
      {p.children}
    </div>
  );
}

export function SetText({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <span className="set-text">
      <b>{title}</b>
      <small>{children}</small>
    </span>
  );
}

/** Whatever has to do with the plan is on the website. */
export function WebsiteLink({ siteUrl, children }: { siteUrl: string; children: ReactNode }) {
  return (
    <a
      className="btn primary"
      href={`${siteUrl}/account#plan`}
      target="_blank"
      rel="noreferrer"
      data-testid="cloud-website"
    >
      {children} <Icon name="external" size={14} />
    </a>
  );
}
