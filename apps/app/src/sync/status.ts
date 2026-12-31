import type { CloudStatus } from '../cloud/status';
import type { AuthStatus } from '../market/auth';
import type { SyncView } from './sync';

/** Sync as one part of the cloud. `null`: this platform has no sync, or it is not known yet. */
export function syncStatus(v: SyncView, auth: AuthStatus, offline = false): CloudStatus | null {
  if (offline) return { kind: 'problem', text: 'Offline' };
  if (auth === 'error') return { kind: 'problem', text: 'Not signed in' };
  if (auth === 'signed-out' || auth === 'signing-in') return { kind: 'off', text: 'Sync is off' };
  if (v.browser) return { kind: 'busy', text: 'Waiting for your browser' };
  switch (v.state) {
    case 'hidden':
      return null;
    case 'allow':
      return { kind: 'problem', text: 'Sign in again to sync' };
    case 'ask':
      return { kind: 'problem', text: 'Which charts do you want to use?' };
    case 'off':
    case 'plan':
      if (v.working) return { kind: 'busy', text: 'Turning on…' };
      return { kind: v.note ? 'problem' : 'off', text: 'Sync is off' };
    case 'on':
      if (v.ask) return { kind: 'problem', text: 'Sync needs your answer' };
      if (v.level === 'none' && v.note) return { kind: 'problem', text: 'Sync is paused' };
      if (v.note) return { kind: 'problem', text: 'Sync needs attention' };
      if (v.pending || !v.last) return { kind: 'busy', text: 'Syncing…' };
      return { kind: 'ok', text: 'Synced' };
  }
}
