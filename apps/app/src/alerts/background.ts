import { useSyncExternalStore } from 'react';
import { isTauri } from '../data/tauri';
import { readJson, writeJson } from '../lib/storage';

/**
 * Background alerts (desktop app only): closing the window hides it and Openwick stays in the system tray, so the
 * alert engine keeps running. The Rust side is `src-tauri/src/background.rs`; the setting lives here and is sent to
 * it on every start.
 */
export const BACKGROUND_KEY = 'openwick.alerts.background.v1';
const HIDDEN_EVENT = 'openwick://hidden';

export interface BackgroundState {
  enabled: boolean;
  /** The window is closed to the tray right now. */
  hidden: boolean;
  /** Why it could not be switched on. */
  error: string | null;
}

interface Stored {
  enabled: boolean;
  /** The "still running" notice was shown once. */
  noticed: boolean;
}

/** What the store needs from the desktop shell. */
export interface Shell {
  setBackground(enabled: boolean): Promise<void>;
  notify(title: string, body: string): Promise<void>;
  onHidden(cb: (hidden: boolean) => void): Promise<unknown>;
}

/** The Tauri app on Windows, macOS or Linux (not a browser and not a phone). */
export function isDesktopApp(): boolean {
  return (
    isTauri() &&
    typeof navigator !== 'undefined' &&
    !/android|iphone|ipad|ipod/i.test(navigator.userAgent)
  );
}

const tauriShell: Shell = {
  async setBackground(enabled) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('background_set', { enabled });
  },
  async notify(title, body) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('notify', { title, body });
  },
  async onHidden(cb) {
    const { listen } = await import('@tauri-apps/api/event');
    return listen<boolean>(HIDDEN_EVENT, (e) => cb(e.payload));
  },
};

export class BackgroundStore {
  private state: BackgroundState = { enabled: false, hidden: false, error: null };
  private noticed = false;
  private readonly subs = new Set<() => void>();
  /** Only the newest switch request may change the state. */
  private request = 0;

  constructor(private readonly shell: Shell | null) {
    if (!shell) return;
    const saved = readJson<Partial<Stored>>(BACKGROUND_KEY);
    this.noticed = saved?.noticed === true;
    void shell.onHidden((hidden) => this.onHidden(hidden)).catch(() => undefined);
    if (saved?.enabled === true) void this.set(true);
  }

  get supported(): boolean {
    return this.shell !== null;
  }

  get = (): BackgroundState => this.state;

  subscribe = (cb: () => void): (() => void) => {
    this.subs.add(cb);
    return () => this.subs.delete(cb);
  };

  async set(enabled: boolean): Promise<void> {
    if (!this.shell) return;
    const id = ++this.request;
    this.patch({ enabled, error: null });
    try {
      await this.shell.setBackground(enabled);
      if (id === this.request) this.save();
    } catch (e) {
      if (id !== this.request) return;
      // The saved choice stays as it was: a tray that is missing today may be there at the next start.
      this.patch({ enabled: false, error: e instanceof Error ? e.message : String(e) });
    }
  }

  notify(title: string, body: string): void {
    void this.shell
      ?.notify(title, body)
      .catch((e: unknown) => console.error('notification failed', e));
  }

  private onHidden(hidden: boolean): void {
    this.patch({ hidden });
    if (!hidden || this.noticed) return;
    this.noticed = true;
    this.save();
    this.notify(
      'Openwick is still running',
      'Your alerts keep working in the background. To quit, use the tray icon, or start Openwick again and switch this off in the Alerts tab.',
    );
  }

  private save(): void {
    writeJson(BACKGROUND_KEY, {
      enabled: this.state.enabled,
      noticed: this.noticed,
    } satisfies Stored);
  }

  private patch(p: Partial<BackgroundState>): void {
    this.state = { ...this.state, ...p };
    for (const cb of this.subs) cb();
  }
}

export const backgroundStore = new BackgroundStore(isDesktopApp() ? tauriShell : null);

export function useBackground(): BackgroundState {
  return useSyncExternalStore(backgroundStore.subscribe, backgroundStore.get);
}
