/** Starter strategies bundled with the Studio (from openwick-engine/examples and openwick-engine/examples/projects). */
import emaCross from '../../../../openwick-engine/examples/ema_cross.star?raw';
import rsiReversion from '../../../../openwick-engine/examples/rsi_reversion.star?raw';
import rsi2 from '../../../../openwick-engine/examples/rsi2_pullback.star?raw';
import bollinger from '../../../../openwick-engine/examples/bollinger_breakout.star?raw';
import donchian from '../../../../openwick-engine/examples/donchian_breakout.star?raw';
import macd from '../../../../openwick-engine/examples/macd_momentum.star?raw';
import tripleEma from '../../../../openwick-engine/examples/triple_ema_swing.star?raw';
import trendMain from '../../../../openwick-engine/examples/projects/trend-filter/main.star?raw';
import trendFilters from '../../../../openwick-engine/examples/projects/trend-filter/lib/filters.star?raw';
import trendSignals from '../../../../openwick-engine/examples/projects/trend-filter/lib/signals.star?raw';
import type { Files } from './project';

export interface Template {
  id: string;
  name: string;
  description: string;
  files: Files;
}

const one = (id: string, name: string, description: string, src: string): Template => ({
  id,
  name,
  description,
  files: { 'main.star': src },
});

export const TEMPLATES: Template[] = [
  one(
    'ema-cross',
    'EMA cross',
    'Trend following: fast EMA crosses slow EMA, with a stop.',
    emaCross,
  ),
  one('rsi-reversion', 'RSI reversion', 'Buy oversold, exit when RSI recovers.', rsiReversion),
  one('rsi2-pullback', 'RSI(2) pullback', 'Short-term pullback inside an uptrend.', rsi2),
  one('bollinger-breakout', 'Bollinger breakout', 'Trade closes outside the bands.', bollinger),
  one(
    'donchian-breakout',
    'Donchian breakout',
    'Turtle-style channel breakout with an ATR stop.',
    donchian,
  ),
  one('macd-momentum', 'MACD momentum', 'MACD histogram momentum entries.', macd),
  one('triple-ema', 'Triple EMA swing', 'Three EMAs for swing trends.', tripleEma),
  {
    id: 'trend-filter',
    name: 'Trend filter (3 files)',
    description: 'A multi-file project: main.star loads lib/filters.star and lib/signals.star.',
    files: {
      'main.star': trendMain,
      'lib/filters.star': trendFilters,
      'lib/signals.star': trendSignals,
    },
  },
];

export const templateById = (id: string): Template | undefined =>
  TEMPLATES.find((t) => t.id === id);
