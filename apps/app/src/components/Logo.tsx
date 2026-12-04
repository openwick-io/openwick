import {
  MARK_BODY,
  MARK_FLAME,
  MARK_LOWER_WICK,
  WORD_PATH,
  WORD_TRANSFORM,
  WORDMARK_VIEWBOX,
} from './brandPaths';

/**
 * The Openwick logo: a hollow (bullish) candle whose upper wick is a flame. Body and lettering use
 * currentColor; the flame uses the Flame accent. Paths are shared with the website's brand kit.
 */
export function Logo({ size = 22, withText = false }: { size?: number; withText?: boolean }) {
  const mark = (
    <>
      <rect
        x={MARK_BODY.x}
        y={MARK_BODY.y}
        width={MARK_BODY.w}
        height={MARK_BODY.h}
        rx={MARK_BODY.rx}
        fill="none"
        stroke="currentColor"
        strokeWidth={MARK_BODY.sw}
      />
      <path
        d={MARK_LOWER_WICK}
        stroke="currentColor"
        strokeWidth={MARK_BODY.sw}
        strokeLinecap="round"
      />
      <path d={MARK_FLAME} fill="var(--logo-flame)" />
    </>
  );
  if (!withText) {
    return (
      <span className="logo" aria-label="Openwick">
        <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
          {mark}
        </svg>
      </span>
    );
  }
  const [, , w = 1, h = 1] = WORDMARK_VIEWBOX.split(' ').map(Number);
  return (
    <span className="logo" aria-label="Openwick">
      <svg viewBox={WORDMARK_VIEWBOX} height={size} width={(size * w) / h} aria-hidden="true">
        {mark}
        <path d={WORD_PATH} transform={WORD_TRANSFORM} fill="currentColor" />
      </svg>
    </span>
  );
}
