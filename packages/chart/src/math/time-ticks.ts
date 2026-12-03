import type { Tick } from '../types';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

type Step = { ms: number } | { months: number };

const STEPS: Step[] = [
  { ms: MIN },
  { ms: 2 * MIN },
  { ms: 5 * MIN },
  { ms: 10 * MIN },
  { ms: 15 * MIN },
  { ms: 30 * MIN },
  { ms: HOUR },
  { ms: 2 * HOUR },
  { ms: 3 * HOUR },
  { ms: 6 * HOUR },
  { ms: 12 * HOUR },
  { ms: DAY },
  { ms: 2 * DAY },
  { ms: 7 * DAY },
  { months: 1 },
  { months: 3 },
  { months: 6 },
  { months: 12 },
  { months: 24 },
  { months: 60 },
  { months: 120 },
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const pad2 = (n: number) => String(n).padStart(2, '0');

function approxMs(s: Step): number {
  return 'ms' in s ? s.ms : s.months * 30.4375 * DAY;
}

/** Pick the smallest step that yields at most `target` ticks over `span` ms. */
export function pickTimeStep(span: number, target: number): Step {
  for (const s of STEPS) {
    if (span / approxMs(s) <= target) return s;
  }
  return STEPS[STEPS.length - 1] as Step;
}

/** Tick label (UTC). Day starts on sub-day axes are shown as dates and flagged major. */
function label(t: number, s: Step): { label: string; major: boolean } {
  const d = new Date(t);
  const y = d.getUTCFullYear();
  const mo = d.getUTCMonth();
  const day = d.getUTCDate();
  const isMidnight = t % DAY === 0;
  if ('months' in s) {
    if (s.months >= 12 || mo === 0) return { label: String(y), major: mo === 0 };
    return { label: MONTHS[mo] as string, major: false };
  }
  if (s.ms >= DAY) {
    if (day === 1) return { label: mo === 0 ? String(y) : (MONTHS[mo] as string), major: true };
    return { label: String(day), major: false };
  }
  if (isMidnight) return { label: day === 1 ? (MONTHS[mo] as string) : String(day), major: true };
  return { label: `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`, major: false };
}

/** UTC-aligned time ticks within [from,to]. `target` is the approximate maximum tick count. */
export function timeTicks(from: number, to: number, target = 6): Tick[] {
  if (!(to > from)) return [];
  const step = pickTimeStep(to - from, target);
  const out: Tick[] = [];
  if ('ms' in step) {
    let t = Math.ceil(from / step.ms) * step.ms;
    for (; t <= to && out.length < 1000; t += step.ms) {
      const l = label(t, step);
      out.push({ value: t, label: l.label, major: l.major });
    }
    return out;
  }
  const start = new Date(from);
  let y = start.getUTCFullYear();
  let m = start.getUTCMonth();
  m = Math.floor(m / step.months) * step.months;
  if (step.months >= 12) {
    m = 0;
    y = Math.floor(y / (step.months / 12)) * (step.months / 12);
  }
  for (let guard = 0; guard < 1000; guard++) {
    const t = Date.UTC(y, m, 1);
    if (t > to) break;
    if (t >= from) {
      const l = label(t, step);
      out.push({ value: t, label: l.label, major: l.major });
    }
    m += step.months;
    y += Math.floor(m / 12);
    m %= 12;
  }
  return out;
}

/** Full UTC timestamp for the crosshair label, e.g. `2026-12-03 14:30`. */
export function formatCrosshairTime(t: number, intervalMs: number): string {
  const d = new Date(t);
  const date = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  if (intervalMs >= DAY) return date;
  return `${date} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}
