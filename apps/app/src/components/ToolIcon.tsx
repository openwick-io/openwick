import { toolIconSvg, type DrawingType } from '@openwick/chart';

/** Icon for a drawing tool, see packages/chart/src/drawings/toolIcons.ts. */
export function ToolIcon({ type, size = 20 }: { type: DrawingType; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      // our own fixed markup, never from user input
      dangerouslySetInnerHTML={{ __html: toolIconSvg(type) }}
    />
  );
}
