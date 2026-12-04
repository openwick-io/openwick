import { useEffect, useRef, type ReactNode } from 'react';
import { Chart } from '@openwick/chart';

interface Props {
  onReady(chart: Chart | null): void;
  children?: ReactNode;
}

/** Thin React wrapper: owns a Chart instance's lifecycle; no chart logic lives here. */
export function ChartView({ onReady, children }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const ready = useRef(onReady);
  ready.current = onReady;

  useEffect(() => {
    const c = new Chart(host.current as HTMLDivElement);
    ready.current(c);
    return () => {
      ready.current(null);
      c.destroy();
    };
  }, []);

  return (
    <div className="chart-wrap">
      <div ref={host} className="chart-host" data-testid="chart" />
      {children}
    </div>
  );
}
