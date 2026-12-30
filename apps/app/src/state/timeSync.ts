import type { Chart } from '@openwick/chart';

type View = Pick<Chart, 'getVisibleTimeRange' | 'setVisibleTimeRange'>;

/**
 * "Sync time range": when the user moves one chart, the others follow. A chart that gets its data only takes over
 * the shared range, it never changes the others.
 */
export function createTimeSync() {
  /** Charts that have data. */
  const charts = new Set<View>();
  /** The one the user moved last. */
  let lead: View | null = null;
  let on = false;

  const push = (from: View) => {
    if (!on) return;
    const range = from.getVisibleTimeRange();
    for (const c of charts) if (c !== from) c.setVisibleTimeRange(range);
  };
  const first = (): View | undefined => charts.values().next().value;

  const sync = {
    /** Switching on aligns the others with the focused chart. */
    enable(value: boolean, focused: View | null): void {
      on = value;
      const from = focused && charts.has(focused) ? focused : first();
      if (on && from) sync.moved(from);
    },
    /** This chart just got its data. */
    loaded(chart: View): void {
      charts.delete(chart);
      const from = lead ?? first();
      if (on && from && from !== chart) chart.setVisibleTimeRange(from.getVisibleTimeRange());
      charts.add(chart);
    },
    /** Older bars came: the chart may now be able to show all of the shared range. */
    grown(chart: View): void {
      if (on && lead && lead !== chart && charts.has(chart))
        chart.setVisibleTimeRange(lead.getVisibleTimeRange());
    },
    /** The chart was closed, or loads something else. */
    unloaded(chart: View): void {
      charts.delete(chart);
      if (lead === chart) lead = null;
    },
    /** The user (or an agent) moved this chart. */
    moved(chart: View): void {
      if (!charts.has(chart)) return;
      lead = chart;
      push(chart);
    },
    /** The chart moved by itself: a new live bar or a replay step. */
    followed(chart: View): void {
      if (lead === chart) push(chart);
    },
  };
  return sync;
}

export const timeSync = createTimeSync();
