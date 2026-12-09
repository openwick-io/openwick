import { useEffect, useSyncExternalStore } from 'react';
import type { AuthSession, AuthState } from '../market/auth';

const SIGNED_OUT: AuthState = {
  status: 'signed-out',
  user: null,
  error: null,
  via: null,
  waiting: null,
  device: null,
};

/** Subscribe to an AuthSession and restore it once on mount. `null` session = no accounts (mock). */
export function useAuth(session: AuthSession | null): AuthState {
  const state = useSyncExternalStore(
    (cb) => (session ? session.onChange(cb) : () => undefined),
    () => (session ? session.current() : SIGNED_OUT),
  );
  useEffect(() => {
    if (!session) return;
    void session.restore(); // idempotent: a no-op unless signed out and idle
  }, [session]);
  return state;
}
