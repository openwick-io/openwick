import type { SVGProps } from 'react';

const P = {
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  folderOpen:
    'M3 8V6a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v1M3 8h19l-2 9a2 2 0 0 1-2 1H5a2 2 0 0 1-2-2z',
  file: 'M7 3h7l5 5v13H7zM14 3v5h5',
  fileCode: 'M7 3h7l5 5v13H7zM14 3v5h5M11 13l-2 2 2 2m3-4 2 2-2 2',
  code: 'm9 8-4 4 4 4m6-8 4 4-4 4',
  chevR: 'm9 6 6 6-6 6',
  chevD: 'm6 9 6 6 6-6',
  chevronLeft: 'm15 6-6 6 6 6',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3',
  unlock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 7.5-2',
  plus: 'M12 5v14M5 12h14',
  fileNew: 'M7 3h7l5 5v13H7zM14 3v5h5M12 12v5m-2.5-2.5h5',
  folderNew:
    'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 10v5m-2.5-2.5h5',
  x: 'M6 6l12 12M18 6 6 18',
  play: 'M7 5v14l12-7z',
  alert: 'M12 4 3 20h18zM12 10v4m0 3h.01',
  terminal: 'm5 8 4 4-4 4m7 0h7',
  chart: 'M4 20V4m0 16h16M8 16v-5m4 5V8m4 8v-3',
  sliders: 'M4 7h10m4 0h2M4 17h4m4 0h8M14 5v4m-6 6v4',
  upload: 'M12 16V4m-5 5 5-5 5 5M5 20h14',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm9 16-4.2-4.2',
  trash: 'M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13',
  pencil: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  star: 'm12 3 2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 17l-5.6 3 1.3-6.2L3 9.5l6.3-.7z',
  shield: 'M12 3 5 6v5c0 5 3.4 8.6 7 10 3.6-1.4 7-5 7-10V6z',
  key: 'M14 10a4 4 0 1 1-1.2-2.8M14 10h7m-3 0v3m-2-3v2',
  cloud: 'M7 18a4 4 0 0 1-.5-8A6 6 0 0 1 18 9.5 4 4 0 0 1 17 18z',
  cloudOff: 'M3 3l18 18M7 18a4 4 0 0 1-.5-8 6 6 0 0 1 2-2.8M18 9.5A4 4 0 0 1 17 18H9',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  download: 'M12 4v12m-5-5 5 5 5-5M5 20h14',
  info: 'M12 9v.01M11 12h1v5h1m-1-14a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z',
  home: 'M4 11 12 4l8 7v9h-5v-6H9v6H4z',
  stop: 'M7 7h10v10H7z',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6',
  dots: 'M6 12h.01M12 12h.01M18 12h.01',
} as const;
export type SxIcon = keyof typeof P;

export function SxI({
  name,
  size = 16,
  ...rest
}: { name: SxIcon; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      <path d={P[name]} />
    </svg>
  );
}
