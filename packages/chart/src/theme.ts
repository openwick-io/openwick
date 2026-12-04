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

/** Geist Mono is bundled by the app (see apps/app/src/styles.css); fallbacks keep digits tabular. */
const FONT =
  "'Geist Mono', ui-monospace, 'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace";

/* Palettes mirror the Openwick design tokens (openwick.io): ink surfaces, hairline graticule, Flame accent. */

export const darkTheme: Theme = {
  background: '#131418',
  text: '#b9bcc3',
  textMuted: '#8b9099',
  grid: 'rgba(255,255,255,0.035)',
  axisBorder: 'rgba(255,255,255,0.075)',
  paneSeparator: 'rgba(255,255,255,0.13)',
  up: '#3ddc97',
  down: '#ff5d6c',
  volumeUp: 'rgba(61,220,151,0.28)',
  volumeDown: 'rgba(255,93,108,0.28)',
  line: '#7aa2ff',
  areaTop: 'rgba(122,162,255,0.30)',
  areaBottom: 'rgba(122,162,255,0.02)',
  accent: '#ffb547',
  onAccent: '#1a1206',
  crosshair: 'rgba(241,239,234,0.38)',
  crosshairLabel: '#2a2d35',
  onCrosshairLabel: '#f1efea',
  selection: '#ffb547',
  watermark: 'rgba(241,239,234,0.05)',
  buy: '#3ddc97',
  sell: '#ff5d6c',
  close: '#c9a7ff',
  tooltipBg: 'rgba(25,27,32,0.96)',
  tooltipText: '#f1efea',
  fontFamily: FONT,
  fontSize: 11,
};

export const lightTheme: Theme = {
  background: '#fbfaf8',
  text: '#33363c',
  textMuted: '#5b5f67',
  grid: 'rgba(11,12,14,0.045)',
  axisBorder: 'rgba(11,12,14,0.09)',
  paneSeparator: 'rgba(11,12,14,0.15)',
  up: '#0d8a57',
  down: '#d02c41',
  volumeUp: 'rgba(13,138,87,0.25)',
  volumeDown: 'rgba(208,44,65,0.25)',
  line: '#2f5fd0',
  areaTop: 'rgba(47,95,208,0.24)',
  areaBottom: 'rgba(47,95,208,0.02)',
  accent: '#ec7c0e',
  onAccent: '#120b02',
  crosshair: 'rgba(11,12,14,0.42)',
  crosshairLabel: '#1a1b1f',
  onCrosshairLabel: '#f1efea',
  selection: '#ec7c0e',
  watermark: 'rgba(11,12,14,0.05)',
  buy: '#0d8a57',
  sell: '#d02c41',
  close: '#7c4dff',
  tooltipBg: 'rgba(251,250,248,0.97)',
  tooltipText: '#0b0c0e',
  fontFamily: FONT,
  fontSize: 11,
};
