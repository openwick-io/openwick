import { useId } from 'react';

export function Sparkline({
  points,
  width = 120,
  height = 36,
  className,
  strokeWidth = 1.5,
  fill = true,
}: {
  points: number[];
  width?: number;
  height?: number;
  className?: string;
  strokeWidth?: number;
  fill?: boolean;
}) {
  const id = useId();
  if (!points || points.length < 2) {
    return (
      <svg
        className={className}
        viewBox={`0 0 ${width} ${height}`}
        width={width}
        height={height}
        aria-hidden="true"
      >
        <line
          x1="0"
          x2={width}
          y1={height / 2}
          y2={height / 2}
          stroke="var(--line-2)"
          strokeDasharray="2 4"
        />
      </svg>
    );
  }
  const pad = strokeWidth + 1;
  const xs = (i: number) => (i / (points.length - 1)) * width;
  const ys = (v: number) => pad + (1 - Math.max(0, Math.min(1, v))) * (height - pad * 2);
  const d = points
    .map((v, i) => `${i ? 'L' : 'M'}${xs(i).toFixed(1)} ${ys(v).toFixed(1)}`)
    .join('');
  const upTrend = points[points.length - 1]! >= points[0]!;
  const color = upTrend ? 'var(--up)' : 'var(--down)';
  const last = points[points.length - 1]!;
  return (
    <svg
      className={className}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      aria-hidden="true"
      preserveAspectRatio="none"
    >
      {fill && (
        <>
          <defs>
            <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={color} stopOpacity="0.28" />
              <stop offset="1" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`${d}L${width} ${height}L0 ${height}Z`} fill={`url(#${CSS.escape(id)})`} />
        </>
      )}
      <path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      <circle cx={width - 0.5} cy={ys(last)} r={2.2} fill={color} />
    </svg>
  );
}
