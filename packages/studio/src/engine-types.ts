// Shapes of the engine's results. The engine itself runs on Openwick's servers (see api/platform.ts `run`), never in
// the browser; these mirror @openwick/engine's types.

/** An OHLCV bar. `t` is the bar open time in Unix milliseconds. */
export interface Bar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}
export type Kind = 'strategy' | 'indicator';
export type Side = 'buy' | 'sell' | 'close';
export type Pane = 'price' | 'new';
export interface Signal {
  bar_time: number;
  side: Side;
  price: number;
  stop_loss: number | null;
  take_profit: number | null;
  note: string;
}
export interface Plot {
  name: string;
  pane: 'price' | 'new';
  color: string;
  points: Array<[number, number | null]>;
}
export interface HLine {
  name: string;
  value: number;
  pane: 'price' | 'new';
  color: string;
}
export interface Stats {
  trades: number;
  win_rate: number | null;
  net_return_pct: number;
  max_drawdown_pct: number;
}
export interface ScriptError {
  message: string;
  line: number | null;
  file?: string | null;
}
export interface RunResult {
  bars: number;
  duration_ms: number;
  logs: string[];
  signals: Signal[];
  plots: Plot[];
  hlines: HLine[];
  stats?: Stats;
  error?: ScriptError;
}
