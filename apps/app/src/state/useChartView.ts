import { useEffect, useState } from 'react';
import type { Chart, TimeRange } from '@openwick/chart';

/** The visible time window of a chart. Changes with every frame of a pan: use it only in small components. */
export function useChartView(chart: Chart | null): TimeRange | null {
  const [view, setView] = useState<TimeRange | null>(() => chart?.getVisibleTimeRange() ?? null);
  useEffect(() => {
    if (!chart) return setView(null);
    setView(chart.getVisibleTimeRange());
    return chart.on('view', setView);
  }, [chart]);
  return view;
}
