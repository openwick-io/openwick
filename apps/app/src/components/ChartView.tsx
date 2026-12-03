import { useEffect, useRef } from 'react';
import { Chart, type Candle } from '@openwick/chart';

interface Props {
  candles: readonly Candle[];
  intervalMs: number;
}

/** Thin React wrapper: owns a Chart instance's lifecycle, no chart logic lives here. */
export function ChartView({ candles, intervalMs }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<Chart | null>(null);

  useEffect(() => {
    const c = new Chart(host.current as HTMLDivElement);
    chart.current = c;
    return () => {
      c.destroy();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    chart.current?.setData(candles, intervalMs);
  }, [candles, intervalMs]);

  return <div ref={host} className="chart-host" data-testid="chart" />;
}
