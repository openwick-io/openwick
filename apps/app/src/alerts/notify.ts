/** Delivery helpers: a synthesized beep (no asset files) and the web Notification API. */

let ctx: AudioContext | null = null;

/** Two short sine beeps. Silent (no throw) when audio is unavailable or blocked before a user gesture. */
export function beep(): void {
  try {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    ctx ??= new Ctor();
    if (ctx.state === 'suspended') void ctx.resume();
    const t0 = ctx.currentTime;
    [880, 1175].forEach((freq, i) => {
      const osc = ctx!.createOscillator();
      const gain = ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = t0 + i * 0.16;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(start);
      osc.stop(start + 0.15);
    });
  } catch {
    /* audio not available */
  }
}

export type NotifyPermission = 'granted' | 'denied' | 'default' | 'unsupported';

export function notifyPermission(): NotifyPermission {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

/** Must be called from a user gesture. */
export async function requestNotifyPermission(): Promise<NotifyPermission> {
  if (typeof Notification === 'undefined') return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return notifyPermission();
  }
}

/** OS notification via the webview / browser (also what the desktop app uses). */
export function systemNotify(title: string, body: string): void {
  if (notifyPermission() !== 'granted') return;
  try {
    new Notification(title, { body, tag: `openwick-${title}`, silent: true });
  } catch {
    /* some mobile webviews only allow ServiceWorker notifications */
  }
}
