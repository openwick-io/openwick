export interface Theme {
  background: string;
  text: string;
  textMuted: string;
  grid: string;
  axisBorder: string;
  paneSeparator: string;
  up: string;
  down: string;
  /** Volume histogram colours (usually up/down with alpha). */
  volumeUp: string;
  volumeDown: string;
  /** Line/area chart colour. */
  line: string;
  areaTop: string;
  areaBottom: string;
  accent: string;
  /** Text colour drawn on top of `accent` fills. */
  onAccent: string;
  crosshair: string;
  crosshairLabel: string;
  onCrosshairLabel: string;
  /** Selected drawing handles. */
  selection: string;
  watermark: string;
  buy: string;
  sell: string;
  close: string;
  tooltipBg: string;
  tooltipText: string;
  fontFamily: string;
  fontSize: number;
}

const FONT =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Inter', Roboto, Ubuntu, 'Helvetica Neue', sans-serif";

export const darkTheme: Theme = {
  background: '#0c0f15',
  text: '#d3d8e2',
  textMuted: '#7c8597',
  grid: '#161b25',
  axisBorder: '#232a37',
  paneSeparator: '#262d3a',
  up: '#1fc48b',
  down: '#ff4f6a',
  volumeUp: 'rgba(31,196,139,0.28)',
  volumeDown: 'rgba(255,79,106,0.28)',
  line: '#5d9cff',
  areaTop: 'rgba(93,156,255,0.32)',
  areaBottom: 'rgba(93,156,255,0.02)',
  accent: '#b8f34a',
  onAccent: '#0c0f15',
  crosshair: '#5f6a7d',
  crosshairLabel: '#2b3342',
  onCrosshairLabel: '#e8ecf3',
  selection: '#b8f34a',
  watermark: 'rgba(160,175,200,0.06)',
  buy: '#1fc48b',
  sell: '#ff4f6a',
  close: '#c9a7ff',
  tooltipBg: 'rgba(22,27,37,0.96)',
  tooltipText: '#e2e7ef',
  fontFamily: FONT,
  fontSize: 11,
};

export const lightTheme: Theme = {
  background: '#ffffff',
  text: '#1c2230',
  textMuted: '#6a7386',
  grid: '#f0f2f6',
  axisBorder: '#dde1e8',
  paneSeparator: '#d5dae3',
  up: '#0ea371',
  down: '#e8364f',
  volumeUp: 'rgba(14,163,113,0.25)',
  volumeDown: 'rgba(232,54,79,0.25)',
  line: '#2f6fe0',
  areaTop: 'rgba(47,111,224,0.25)',
  areaBottom: 'rgba(47,111,224,0.02)',
  accent: '#4d7c0f',
  onAccent: '#ffffff',
  crosshair: '#8a93a5',
  crosshairLabel: '#2b3342',
  onCrosshairLabel: '#ffffff',
  selection: '#4d7c0f',
  watermark: 'rgba(40,50,70,0.05)',
  buy: '#0ea371',
  sell: '#e8364f',
  close: '#7c4dff',
  tooltipBg: 'rgba(255,255,255,0.97)',
  tooltipText: '#1c2230',
  fontFamily: FONT,
  fontSize: 11,
};
