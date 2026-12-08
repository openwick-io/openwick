import { useEffect, useRef, useState } from 'react';
import { isTauri } from '../data/tauri';

/** The Openwick app on Android (not a phone browser, where back must keep navigating normally). */
export function isAndroidApp(): boolean {
  return isTauri() && typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent);
}

export type BackAction = 'exit' | 'history' | 'confirm';

/**
 * What the Android back button does: go back inside the app (sheets, pages and dialogs push a history entry, see
 * `useBackClose`); when nothing is left ask before leaving the app, and a second back press while that question is
 * open closes the app.
 */
export function backAction(s: { dialogOpen: boolean; canGoBack: boolean }): BackAction {
  if (s.dialogOpen) return 'exit';
  if (s.canGoBack) return 'history';
  return 'confirm';
}

function exitApp(): void {
  void import('@tauri-apps/api/app').then(({ exit }) => exit(0)).catch(() => undefined);
}

/**
 * Android app only: intercepts the back button (Tauri's `back-button` event) and asks "Do you really want to exit
 * the app?" instead of closing at once; back again while it is open closes the app. Browsers and the desktop app are not affected.
 */
export function useAndroidExitConfirm(): { open: boolean; close(): void; exitApp(): void } {
  const [open, setOpen] = useState(false);
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    if (!isAndroidApp()) return;
    let live = true;
    let stop: (() => void) | null = null;
    void import('@tauri-apps/api/app')
      .then(({ onBackButtonPress }) =>
        onBackButtonPress(({ canGoBack }) => {
          const a = backAction({ dialogOpen: openRef.current, canGoBack });
          if (a === 'exit') exitApp();
          else if (a === 'history') window.history.back();
          else setOpen(true);
        }),
      )
      .then((listener) => {
        const unregister = () => void listener.unregister().catch(() => undefined);
        if (live) stop = unregister;
        else unregister();
      })
      .catch(() => undefined);
    return () => {
      live = false;
      stop?.();
    };
  }, []);
  return {
    open,
    close: () => setOpen(false),
    exitApp,
  };
}
