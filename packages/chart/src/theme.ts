export interface Theme {
  background: string;
  text: string;
  textMuted: string;
  grid: string;
  axisBorder: string;
  up: string;
  down: string;
  accent: string;
  /** Text colour drawn on top of `accent` fills. */
  onAccent: string;
  crosshair: string;
  fontFamily: string;
  fontSize: number;
}

export const darkTheme: Theme = {
  background: '#0a0c10',
  text: '#c9d1d9',
  textMuted: '#6b7480',
  grid: '#151922',
  axisBorder: '#232935',
  up: '#2ebd85',
  down: '#f6465d',
  accent: '#b8f34a',
  onAccent: '#0a0c10',
  crosshair: '#6b7480',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  fontSize: 11,
};
