import type { SVGProps } from 'react';

/**
 * Openwick's own icon set: 24x24 grid, 1.6 stroke, round caps. Drawn for this app (no third-party
 * icon fonts or copied glyphs).
 */
const PATHS = {
  cursor: <path d="M6 4l12 7-5.5 1.4L10 18z" />,
  crosshair: (
    <>
      <path d="M12 3v6M12 15v6M3 12h6M15 12h6" />
      <circle cx="12" cy="12" r="1.2" />
    </>
  ),
  trend: (
    <>
      <path d="M5 19L19 5" />
      <circle cx="5" cy="19" r="1.8" />
      <circle cx="19" cy="5" r="1.8" />
    </>
  ),
  ray: (
    <>
      <path d="M5 17L21 7" />
      <circle cx="5" cy="17" r="1.8" />
      <circle cx="12" cy="12.6" r="1.8" />
    </>
  ),
  hline: (
    <>
      <path d="M3 12h18" />
      <circle cx="12" cy="12" r="1.8" />
    </>
  ),
  vline: (
    <>
      <path d="M12 3v18" />
      <circle cx="12" cy="12" r="1.8" />
    </>
  ),
  rect: (
    <>
      <rect x="5" y="7" width="14" height="10" rx="1" />
      <circle cx="5" cy="7" r="1.6" />
      <circle cx="19" cy="17" r="1.6" />
    </>
  ),
  fib: (
    <>
      <path d="M4 5h16M4 9.5h16M4 13h16M4 19h16" />
      <path d="M6 19L18 5" strokeDasharray="2 2" />
    </>
  ),
  text: <path d="M6 6h12M12 6v13M9.5 19h5" />,
  measure: (
    <>
      <path d="M5 19V5M5 19h14" />
      <path d="M9 15l3-3 2.5 2L19 9" />
      <path d="M16.5 9H19v2.5" />
    </>
  ),
  magnet: (
    <>
      <path d="M6 4v8a6 6 0 0012 0V4" />
      <path d="M6 8h3M15 8h3M9 4v8a3 3 0 006 0V4" />
    </>
  ),
  pencil: (
    <>
      <path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 013 3L8 19z" />
      <path d="M14.5 6.5l3 3M4 20h6" />
    </>
  ),
  lock: (
    <>
      <rect x="5.5" y="10.5" width="13" height="9" rx="2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 017 0v2.5" />
    </>
  ),
  unlock: (
    <>
      <rect x="5.5" y="10.5" width="13" height="9" rx="2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 016.8-1.2" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M4 4l16 16" />
      <path d="M9.9 6A9.6 9.6 0 0112 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 01-2.8 3.6M6.3 7.6C3.9 9.4 2.5 12 2.5 12S6 18.5 12 18.5c1.5 0 2.8-.4 4-1" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l1 12.5h9l1-12.5" />
      <path d="M10.5 11v5M13.5 11v5" />
    </>
  ),
  undo: <path d="M9 7L5 11l4 4M5 11h9.5a4.5 4.5 0 010 9H12" />,
  redo: <path d="M15 7l4 4-4 4M19 11H9.5a4.5 4.5 0 000 9H12" />,
  camera: (
    <>
      <path d="M4 8.5h3l1.6-2.5h6.8L17 8.5h3v10H4z" />
      <circle cx="12" cy="13" r="3.2" />
    </>
  ),
  fullscreen: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />,
  exitFullscreen: <path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.8v2.4M12 18.8v2.4M21.2 12h-2.4M5.2 12H2.8M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7M18.5 18.5l-1.7-1.7M7.2 7.2L5.5 5.5" />
    </>
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="M15 15l5 5" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  chevronDown: <path d="M7 10l5 5 5-5" />,
  chevronUp: <path d="M7 14l5-5 5 5" />,
  chevronRight: <path d="M10 7l5 5-5 5" />,
  indicators: (
    <>
      <path d="M3 17l5-6 4 3.5L20 5" />
      <path d="M3 20.5h18" />
    </>
  ),
  candles: (
    <>
      <path d="M8 3v3M8 16v5M16 5v4M16 17v3" />
      <rect x="5.5" y="6" width="5" height="10" rx="0.6" fill="currentColor" fillOpacity="0.25" />
      <rect x="13.5" y="9" width="5" height="8" rx="0.6" />
    </>
  ),
  hollow: (
    <>
      <path d="M8 3v3M8 16v5M16 5v4M16 17v3" />
      <rect x="5.5" y="6" width="5" height="10" rx="0.6" />
      <rect x="13.5" y="9" width="5" height="8" rx="0.6" fill="currentColor" fillOpacity="0.35" />
    </>
  ),
  bars: <path d="M8 4v16M5 7h3M8 15h3M16 6v13M13 9h3M16 16h3" />,
  line: <path d="M3 17l5-5 4 3 8-9" />,
  area: (
    <>
      <path d="M3 17l5-5 4 3 8-9" />
      <path d="M3 17l5-5 4 3 8-9V20H3z" fill="currentColor" fillOpacity="0.2" stroke="none" />
    </>
  ),
  volumeCandles: (
    <>
      <path d="M6 4v3M6 15v4M15.5 3v3M15.5 17v4" />
      <rect x="4.5" y="7" width="3" height="8" rx="0.6" />
      <rect x="11" y="6" width="9" height="11" rx="0.6" fill="currentColor" fillOpacity="0.25" />
    </>
  ),
  highLow: (
    <>
      <rect x="4" y="9" width="4" height="10" rx="0.6" fill="currentColor" fillOpacity="0.25" />
      <rect x="10" y="4" width="4" height="11" rx="0.6" fill="currentColor" fillOpacity="0.25" />
      <rect x="16" y="7" width="4" height="9" rx="0.6" fill="currentColor" fillOpacity="0.25" />
    </>
  ),
  compare: (
    <>
      <path d="M3 18l5-7 4 3 8-9" />
      <path d="M3 9l5 3 4-2 8 7" strokeDasharray="2.5 2.5" />
    </>
  ),
  stepLine: <path d="M3 17h5v-6h5v3h4V6h4" />,
  baseline: (
    <>
      <path d="M3 9c3-6 6-5 9 3s6 8 9 2" />
      <path d="M3 12h2M8 12h2M14 12h2M19 12h2" />
    </>
  ),
  columns: (
    <>
      <rect x="4" y="12" width="4" height="8" rx="0.6" />
      <rect x="10" y="5" width="4" height="15" rx="0.6" />
      <rect x="16" y="9" width="4" height="11" rx="0.6" />
    </>
  ),
  heikin: (
    <>
      <path d="M7 4v3M7 15v4M12 6v3M12 16v3M17 3v4M17 13v4" />
      <rect x="5" y="7" width="4" height="8" rx="0.6" fill="currentColor" fillOpacity="0.25" />
      <rect x="10" y="9" width="4" height="7" rx="0.6" fill="currentColor" fillOpacity="0.25" />
      <rect x="15" y="7" width="4" height="6" rx="0.6" fill="currentColor" fillOpacity="0.25" />
    </>
  ),
  watchlist: (
    <>
      <path d="M4 6h3M10 6h10M4 12h3M10 12h10M4 18h3M10 18h10" />
    </>
  ),
  signal: (
    <>
      <path d="M12 3l2.4 5.5 5.6.6-4.2 3.9 1.2 5.8L12 15.9 7 18.8l1.2-5.8L4 9.1l5.6-.6z" />
    </>
  ),
  layers: (
    <>
      <path d="M12 4l8.5 4.5L12 13 3.5 8.5z" />
      <path d="M3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5" />
    </>
  ),
  data: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M4 9.5h16M4 15h16M10 9.5V20" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8.5" r="3.8" />
      <path d="M4.5 20c1.2-4 4-5.5 7.5-5.5s6.3 1.5 7.5 5.5" />
    </>
  ),
  link: (
    <path d="M10 14l4-4M8.5 11.5L6.3 13.7a3.3 3.3 0 004.7 4.7l2.2-2.2M15.5 12.5l2.2-2.2a3.3 3.3 0 00-4.7-4.7l-2.2 2.2" />
  ),
  external: <path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6" />,
  cloudCheck: (
    <>
      <path d="M7 18.5h10a4 4 0 00.7-7.94A5.8 5.8 0 006.5 9.6 4.5 4.5 0 007 18.5z" />
      <path d="M9.3 13.4l2 2 3.6-3.8" />
    </>
  ),
  cloudSync: (
    <>
      <path d="M7 18.5h10a4 4 0 00.7-7.94A5.8 5.8 0 006.5 9.6 4.5 4.5 0 007 18.5z" />
      <path className="turn" d="M14.6 12.4a2.8 2.8 0 10.2 1.4M14.9 10.8v1.8h-1.8" />
    </>
  ),
  cloudAlert: (
    <>
      <path d="M7 18.5h10a4 4 0 00.7-7.94A5.8 5.8 0 006.5 9.6 4.5 4.5 0 007 18.5z" />
      <path d="M12 10.3v3.2M12 15.8v.1" />
    </>
  ),
  cloudOff: (
    <>
      <path d="M7 18.5h10a4 4 0 00.7-7.94A5.8 5.8 0 006.5 9.6 4.5 4.5 0 007 18.5z" />
      <path d="M4.5 4.5l15 15" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M21.5 12h-2M4.5 12h-2M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4M18.7 18.7l-1.4-1.4M6.7 6.7L5.3 5.3" />
    </>
  ),
  moon: <path d="M19.5 14.5A8 8 0 019.5 4.5a8 8 0 1010 10z" />,
  strategy: (
    <>
      <path d="M4 19V5M4 19h16" />
      <path d="M7 15l3.5-4 3 2.5L19 7" />
      <circle cx="19" cy="7" r="1.4" />
    </>
  ),
  bell: (
    <>
      <path d="M6 16.5V11a6 6 0 0112 0v5.5l1.5 2h-15z" />
      <path d="M10 20.5a2 2 0 004 0" />
    </>
  ),
  dot: <circle cx="12" cy="12" r="3.5" fill="currentColor" />,
  panelBottom: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M3.5 14.5h17" />
    </>
  ),
  star: <path d="M12 4l2.3 4.9 5.2.6-3.9 3.6 1.1 5.2L12 15.6l-4.7 2.7 1.1-5.2-3.9-3.6 5.2-.6z" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  logout: <path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h9" />,
  replay: (
    <>
      <path d="M4 12a8 8 0 108-8H8" />
      <path d="M10.5 1.5L7.5 4l3 2.5" />
      <path d="M10.5 9v6l4.5-3z" />
    </>
  ),
  layout: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
      <path d="M12 4.5v15M3.5 12H12" />
    </>
  ),
  trade: (
    <>
      <path d="M8 4v16M8 4L4.5 7.5M8 4l3.5 3.5" />
      <path d="M16 20V4M16 20l-3.5-3.5M16 20l3.5-3.5" />
    </>
  ),
  splitRight: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
      <path d="M12 4.5v15M16.2 9.7v4.6M13.9 12h4.6" />
    </>
  ),
  splitDown: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
      <path d="M3.5 12h17M12 13.5v4.4M9.8 15.7h4.4" />
    </>
  ),
  grip: <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" strokeWidth="2.6" />,
  scissors: (
    <>
      <circle cx="6.5" cy="6.5" r="2.5" />
      <circle cx="6.5" cy="17.5" r="2.5" />
      <path d="M8.4 8.2L20 18M8.4 15.8L20 6" />
    </>
  ),
  stepBack: <path d="M17 6v12M15 12L7 6v12z" />,
  stepForward: <path d="M7 6v12M9 12l8-6v12z" />,
  play: <path d="M8 5.5v13l11-6.5z" fill="currentColor" />,
  pause: <path d="M8 5.5v13M16 5.5v13" strokeWidth="3" />,
  palette: (
    <>
      <path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.3 0 1.9-.9 1.6-2-.4-1.4.4-2.5 1.9-2.5h2c1.9 0 3-1.3 3-3.3C20.5 7.3 16.6 3.5 12 3.5z" />
      <path d="M8 12h.01M10 8h.01M14.5 8h.01" strokeWidth="2.4" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
  agent: (
    <>
      <rect x="4.5" y="8" width="15" height="11" rx="2.5" />
      <path d="M12 8V4.5M2.5 12.5v2.5M21.5 12.5v2.5" />
      <path d="M9 13.5h.01M15 13.5h.01" strokeWidth="2.4" />
    </>
  ),
  menu: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.8" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8" />
    </>
  ),
  more: <path d="M6 12h.01M12 12h.01M18 12h.01" strokeWidth="2.6" />,
  folder: (
    <path d="M3.5 7a1.5 1.5 0 0 1 1.5-1.5h4l2 2.5h8A1.5 1.5 0 0 1 20.5 9.5V17a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 17z" />
  ),
  folderPlus: (
    <>
      <path d="M12 18.5H5A1.5 1.5 0 0 1 3.5 17V7A1.5 1.5 0 0 1 5 5.5h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5V12" />
      <path d="M18 15v6M15 18h6" />
    </>
  ),
  folderOff: (
    <>
      <path d="M12 18.5H5A1.5 1.5 0 0 1 3.5 17V7A1.5 1.5 0 0 1 5 5.5h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5V12" />
      <path d="M15 18h6" />
    </>
  ),
  drag: <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" strokeWidth="3" />,
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({
  name,
  size = 18,
  ...rest
}: { name: IconName; size?: number } & Omit<SVGProps<SVGSVGElement>, 'name'>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {PATHS[name]}
    </svg>
  );
}
