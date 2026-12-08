import { useEffect, useState } from 'react';

/**
 * Which shell the app renders. Both run the same state, data and components; only the layout differs:
 * `desktop` is the toolbar + sidebar terminal, `phone` the touch layout with a bottom tab bar and sheets.
 */
export type FormFactor = 'desktop' | 'phone';

/** Phones in portrait and landscape; tablets get the desktop layout. */
export const PHONE_QUERY = '(max-width: 760px), (max-height: 500px) and (pointer: coarse)';
const OVERRIDE_KEY = 'openwick.ui';

/** `?ui=phone` or `?ui=desktop` forces a layout (kept for the session); `?ui=auto` clears it. */
function override(): FormFactor | null {
  try {
    const q = new URLSearchParams(window.location.search).get('ui');
    if (q === 'auto') sessionStorage.removeItem(OVERRIDE_KEY);
    else if (q === 'phone' || q === 'desktop') sessionStorage.setItem(OVERRIDE_KEY, q);
    const v = sessionStorage.getItem(OVERRIDE_KEY);
    return v === 'phone' || v === 'desktop' ? v : null;
  } catch {
    return null;
  }
}

export function detectFormFactor(): FormFactor {
  const forced = override();
  if (forced) return forced;
  if (typeof window === 'undefined' || !window.matchMedia) return 'desktop';
  return window.matchMedia(PHONE_QUERY).matches ? 'phone' : 'desktop';
}

/** The current form factor; follows rotation and window resizes. */
export function useFormFactor(): FormFactor {
  const [ff, setFf] = useState<FormFactor>(detectFormFactor);
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(PHONE_QUERY);
    const on = () => setFf(detectFormFactor());
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.form = ff;
  }, [ff]);
  return ff;
}
