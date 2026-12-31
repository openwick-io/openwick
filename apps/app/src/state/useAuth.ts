import { useEffect, useSyncExternalStore } from 'react';
import type { AuthSession, AuthState } from '../market/auth';

const SIGNED_OUT: AuthState = {
  status: 'signed-out',
  user: null,
  error: null,
  via: null,
  waiting: null,
  device: null,
  offline: false,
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
  // Started without a connection: signs in by itself as soon as there is one.
  const { offline } = state;
  useEffect(() => {
    if (!session || !offline) return;
    const again = () => void session.retry();
    const timer = setInterval(again, 30_000);
    window.addEventListener('online', again);
    window.addEventListener('focus', again);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', again);
      window.removeEventListener('focus', again);
    };
  }, [session, offline]);
  return state;
}
