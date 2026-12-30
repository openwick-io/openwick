import type { ReactNode } from 'react';
import { PLAN_NAME, type PlanInfo } from '../cloud/plan';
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

/** Plans and prices are on the website. */
export function PricesLink({ siteUrl, children }: { siteUrl: string; children: ReactNode }) {
  return (
    <a
      className="btn"
      href={`${siteUrl}/account#plan`}
      target="_blank"
      rel="noreferrer"
      data-testid="cloud-prices"
    >
      {children} <Icon name="external" size={14} />
    </a>
  );
}

/** The name of the plan, small, next to the name of the user. */
export function PlanBadge({ plan }: { plan: PlanInfo | null }) {
  if (!plan) return null;
  return (
    <span className={`plan-badge ${plan.plan}`} data-testid="plan-badge">
      {PLAN_NAME[plan.plan]}
    </span>
  );
}

export function PlanCard({ plan, siteUrl }: { plan: PlanInfo; siteUrl: string }) {
  const free = plan.plan === 'free';
  return (
    <div className="set-card">
      <div className="set-row" data-testid="plan">
        <span className="set-text">
          <b>{PLAN_NAME[plan.plan]}</b> <span className="plan-active">Active</span>
          <small>
            {free
              ? 'The app is free. Cloud services like sync run on our servers and need Cloud Plus or Cloud Pro.'
              : plan.trial_ends
                ? `Free trial until ${new Date(plan.trial_ends).toLocaleDateString(undefined, { dateStyle: 'medium' })}. It ends by itself.`
                : plan.plan === 'pro'
                  ? 'Syncs your charts, watchlist, paper trading, scripts and Studio projects.'
                  : 'Syncs your charts, watchlist and paper trading.'}
          </small>
        </span>
        <PricesLink siteUrl={siteUrl}>
          {free || plan.trial_ends ? 'See prices' : 'Manage plan'}
        </PricesLink>
      </div>
    </div>
  );
}
