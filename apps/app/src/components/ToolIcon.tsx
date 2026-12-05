import { toolIconSvg, type DrawingType } from '@openwick/chart';

/** Icon for a drawing tool, generated from the tool's own geometry (see packages/chart/src/drawings/icon.ts). */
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
      // markup is produced from numbers by our own generator, never from user input
      dangerouslySetInnerHTML={{ __html: toolIconSvg(type) }}
    />
  );
}
