import { useCallback, type RefObject } from 'react';
import { formatValue, type Candle, type Chart } from '@openwick/chart';
import type { useToasts } from '../components/Toasts';
import { SOURCES, TF_LABEL, displaySymbol, sourceOf, type Timeframe } from '../data';
import { candlesToCsv, downloadText } from '../data/csv-export';

/** The chart as a picture, and its bars as a table. */
export function useChartExport(p: {
  chart: Chart | null;
  candlesRef: RefObject<Candle[]>;
  symbol: string;
  timeframe: Timeframe;
  toast: ReturnType<typeof useToasts>['push'];
}) {
  const { chart, candlesRef, symbol, timeframe, toast } = p;
  const screenshot = useCallback(() => {
    if (!chart) return;
    const c = candlesRef.current[candlesRef.current.length - 1];
    const prec = chart.getPrecision();
    const sub = c
      ? `O ${formatValue(c.open, prec)}  H ${formatValue(c.high, prec)}  L ${formatValue(c.low, prec)}  C ${formatValue(c.close, prec)}`
      : '';
    const canvas = chart.screenshot(
      `${displaySymbol(symbol)} · ${SOURCES[sourceOf(symbol)].short} · ${TF_LABEL[timeframe]}`,
      sub,
    );
    canvas?.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
      a.href = url;
      a.download = `openwick-${displaySymbol(symbol).replace(/[^A-Za-z0-9._-]+/g, '_')}-${timeframe}-${stamp}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast({ title: 'Snapshot saved', body: a.download });
    }, 'image/png');
  }, [chart, candlesRef, symbol, timeframe, toast]);
  /** Download the bars currently visible on the chart as CSV. */
  const exportCsv = useCallback(() => {
    if (!chart) return;
    const range = chart.getVisibleTimeRange();
    const csv = candlesToCsv(candlesRef.current, range);
    if (csv.split('\n').length <= 2)
      return toast({ title: 'Nothing to export', body: 'No bars are visible.' });
    const name = `openwick-${displaySymbol(symbol).replace(/[^A-Za-z0-9._-]+/g, '_')}-${timeframe}.csv`;
    downloadText(name, csv);
    toast({ title: 'CSV exported', body: name });
  }, [chart, candlesRef, symbol, timeframe, toast]);
  return { screenshot, exportCsv };
}
