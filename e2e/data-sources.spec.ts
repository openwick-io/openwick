import { expect, test, type Page } from '@playwright/test';
import { chooseTool, clickPoints } from './lib/app';

/**
 * Data sources: CSV import (no network), exchange selection with faked REST + WebSocket
 * (page.route / page.routeWebSocket: the real exchanges are never contacted), greyed-out
 * timeframes, legacy workspace migration.
 */

const HOUR = 3_600_000;
const T0 = Date.UTC(2024, 0, 1);

/** Deterministic random walk, hourly. */
function bars(n: number, start = T0, step = HOUR) {
  let p = 100;
  return Array.from({ length: n }, (_, i) => {
    const o = p;
    const c = o * (1 + Math.sin(i / 9) * 0.004 + ((i * 7919) % 13) * 0.0003 - 0.0018);
    p = c;
    return {
      t: start + i * step,
      o,
      h: Math.max(o, c) * 1.002,
      l: Math.min(o, c) * 0.998,
      c,
      v: 10 + (i % 17),
    };
  });
}

const csvFixture = (n = 300) =>
  [
    'time,open,high,low,close,volume',
    ...bars(n).map((b) => `${new Date(b.t).toISOString()},${b.o},${b.h},${b.l},${b.c},${b.v}`),
  ].join('\n');

const CORS = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };

async function openSearch(page: Page) {
  await page
    .getByRole('button', { name: 'Symbol search' })
    .or(page.locator('.symbol-btn'))
    .first()
    .click();
}

async function importCsv(page: Page, name: string, content: string) {
  await openSearch(page);
  await page.getByTestId('source-chip-csv').click();
  await page.getByTestId('csv-import-button').click();
  await expect(page.getByTestId('csv-dropzone')).toBeVisible();
  await page
    .getByTestId('csv-file-input')
    .setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(content) });
}

test.describe('CSV import', () => {
  test.beforeEach(async ({ page }) => {
    // Any request to an exchange during these tests is a bug: CSV data never leaves the browser.
    await page.route(
      /api\.(binance|bybit|kraken)\.com|api\.exchange\.coinbase\.com|hyperliquid\.xyz/,
      (r) => r.abort(),
    );
    await page.goto('/?demo=1&symbol=BTCUSDT&tf=1h');
    await expect(page.getByTestId('drawbar')).toBeVisible();
  });

  test('imports a CSV, shows it as Imported, draws on it and exports the visible bars', async ({
    page,
  }) => {
    await importCsv(page, 'fixture-h1.csv', csvFixture());
    // auto-detected mapping, delimiter and timeframe
    for (const [f, i] of [
      ['time', 0],
      ['open', 1],
      ['high', 2],
      ['low', 3],
      ['close', 4],
      ['volume', 5],
    ] as const)
      await expect(page.getByTestId(`csv-mapping-${f}`)).toHaveValue(String(i));
    await expect(page.getByTestId('csv-summary')).toContainText('300');
    await expect(page.getByTestId('csv-detected-tf')).toHaveText('1 hour');
    await page.getByTestId('csv-confirm').click();

    // the chart now shows the imported dataset
    await expect(page.getByTestId('csv-dropzone')).toBeHidden();
    await expect(page.locator('.symbol-btn')).toContainText('fixture-h1');
    await expect(page.locator('.symbol-btn')).toContainText('Imported');
    await expect(page.locator('.legend-symbol')).toHaveText('fixture-h1');
    await expect(page.locator('.live-pill')).toContainText('Offline'); // no stream for files

    // finer timeframes than the file are greyed out, with a tooltip
    await expect(page.getByTestId('tf-1m')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('tf-1m')).toHaveAttribute('data-tip', /imported file/);
    await expect(page.getByTestId('tf-4h')).not.toHaveAttribute('aria-disabled', 'true');

    // drawing tools work on imported data and persist per dataset
    await chooseTool(page, 'trend');
    await clickPoints(page, [
      [0.4, 0.4],
      [0.7, 0.3],
    ]);
    await expect(page.getByTestId('drawing-settings')).toBeVisible();
    const stored = await page.evaluate(() =>
      localStorage.getItem('openwick.drawings.csv:fixture-h1'),
    );
    expect(stored).toContain('"type":"trend"');

    // resampled timeframe still loads
    await page.getByTestId('tf-4h').click();
    await expect(page.locator('.legend-symbol')).toHaveText('fixture-h1');

    // export visible bars
    const dl = page.waitForEvent('download');
    await page.getByTestId('export-csv').click();
    const file = await dl;
    expect(file.suggestedFilename()).toBe('openwick-fixture-h1-4h.csv');
    const text = await (await import('node:fs/promises')).readFile((await file.path())!, 'utf8');
    const lines = text.trim().split('\n');
    expect(lines[0]).toBe('time,open,high,low,close,volume');
    expect(lines.length).toBeGreaterThan(10);

    // dataset survives a reload and can be deleted
    await page.goto('/?demo=1'); // no ?symbol=, so the stored workspace decides
    await expect(page.locator('.legend-symbol')).toHaveText('fixture-h1');
    await openSearch(page);
    await page.getByTestId('source-chip-csv').click();
    await expect(page.getByTestId('symbol-row-csv:fixture-h1')).toBeVisible();
    await page.getByTestId('csv-delete-fixture-h1').click();
    await page.getByTestId('csv-delete-confirm-fixture-h1').click();
    await expect(page.getByTestId('symbol-row-csv:fixture-h1')).toHaveCount(0);
  });

  test('reads European files: semicolons, decimal commas, dd.mm.yyyy, unsorted rows, no volume', async ({
    page,
  }) => {
    const rows = bars(60).map((b) => {
      const d = new Date(b.t);
      const dd = String(d.getUTCDate()).padStart(2, '0');
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const hh = String(d.getUTCHours()).padStart(2, '0');
      const n = (x: number) => x.toFixed(4).replace('.', ',');
      return `${dd}.${mm}.${d.getUTCFullYear()} ${hh}:00;${n(b.o)};${n(b.h)};${n(b.l)};${n(b.c)}`;
    });
    rows.reverse(); // newest first
    await importCsv(page, 'euro.csv', ['Datum;Eröffnung;Hoch;Tief;Schluss', ...rows].join('\n'));
    await expect(page.getByTestId('csv-mapping-volume')).toHaveValue('');
    await expect(page.getByTestId('csv-summary')).toContainText('60');
    await expect(page.getByTestId('csv-summary')).toContainText('sorted');
    await expect(page.getByTestId('csv-summary')).toContainText('No volume');
    await expect(page.getByTestId('csv-detected-tf')).toHaveText('1 hour');
    await page.getByTestId('csv-confirm').click();
    await expect(page.locator('.legend-symbol')).toHaveText('euro');
  });

  test('explains problems instead of importing garbage', async ({ page }) => {
    await importCsv(page, 'bad.csv', 'a,b,c\nfoo,bar,baz\nx,y,z');
    await expect(page.getByTestId('csv-confirm')).toBeDisabled();
    await expect(page.getByTestId('csv-summary')).toContainText('Choose the Time');
    await page.getByTestId('csv-dropzone').click({ trial: true });
    await page.getByTestId('csv-file-input').setInputFiles({
      name: 'tiny.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('only one line'),
    });
    await expect(page.getByTestId('csv-error')).toContainText('fewer than two rows');
  });
});

test.describe('exchanges (faked)', () => {
  /** Fake Bybit + Coinbase + Kraken REST and the Bybit WebSocket. */
  async function fakeExchanges(page: Page) {
    const seen: string[] = [];
    await page.route(/api\.bybit\.com/, async (route) => {
      const u = new URL(route.request().url());
      seen.push(u.pathname + u.search);
      if (u.pathname.endsWith('/instruments-info'))
        return route.fulfill({
          headers: CORS,
          body: JSON.stringify({
            retCode: 0,
            retMsg: 'OK',
            result: {
              list: [
                { symbol: 'ETHUSDT', baseCoin: 'ETH', quoteCoin: 'USDT' },
                { symbol: 'BTCUSDT', baseCoin: 'BTC', quoteCoin: 'USDT' },
              ].map((s) => ({ ...s, status: 'Trading', contractType: 'LinearPerpetual' })),
            },
          }),
        });
      const limit = Number(u.searchParams.get('limit') ?? 200);
      const end = Number(u.searchParams.get('end') ?? T0 + 400 * HOUR);
      const list = Array.from({ length: Math.min(limit, 400) }, (_, i) => {
        const t = end - i * HOUR;
        const p = 2000 + Math.sin(t / HOUR / 7) * 50;
        return [String(t), String(p), String(p + 5), String(p - 5), String(p + 1), '12.5', '0'];
      });
      return route.fulfill({
        headers: CORS,
        body: JSON.stringify({ retCode: 0, retMsg: 'OK', result: { list } }),
      });
    });
    await page.route(/api\.exchange\.coinbase\.com/, (route) => {
      const u = new URL(route.request().url());
      seen.push(u.pathname);
      const rows = Array.from({ length: 300 }, (_, i) => [
        Math.floor(Date.now() / 1000) - i * 3600,
        99,
        101,
        100,
        100.5,
        3,
      ]);
      return route.fulfill({ headers: CORS, body: JSON.stringify(rows) });
    });
    await page.route(/api\.hyperliquid\.xyz/, (route) => {
      const q = route.request().postDataJSON() as {
        type: string;
        dex?: string;
        req?: { coin: string; endTime: number };
      };
      seen.push(`${q.type} ${q.dex ?? q.req?.coin}`);
      const body = q.req
        ? Array.from({ length: 300 }, (_, i) => {
            const t = Math.floor(q.req!.endTime / HOUR) * HOUR - i * HOUR;
            return { t, o: '7000', h: '7010', l: '6990', c: '7005', v: '3' };
          })
        : [
            { universe: [{ name: q.dex ? 'xyz:SP500' : 'BTC', szDecimals: 3 }] },
            [{ markPx: '7184.3' }],
          ];
      return route.fulfill({
        headers: { ...CORS, 'access-control-allow-headers': '*' },
        body: JSON.stringify(body),
      });
    });
    const wsUrls: string[] = [];
    const subs: unknown[] = [];
    await page.routeWebSocket(/^wss:\/\//, (ws) => {
      wsUrls.push(ws.url());
      ws.onMessage((m) => {
        const msg = JSON.parse(String(m)) as { op?: string; args?: string[] };
        subs.push(msg);
        if (msg.op === 'subscribe' && msg.args?.[0]?.startsWith('kline.')) {
          const [, interval, symbol] = msg.args[0].split('.');
          ws.send(JSON.stringify({ success: true, op: 'subscribe' }));
          ws.send(
            JSON.stringify({
              type: 'snapshot',
              topic: msg.args[0],
              data: [
                {
                  start: Date.now(),
                  interval,
                  open: '2000',
                  close: '2001',
                  high: '2002',
                  low: '1999',
                  volume: '1',
                  confirm: false,
                },
              ],
              _symbol: symbol,
            }),
          );
        }
      });
    });
    return { seen, wsUrls, subs };
  }

  test('source chips list per-source symbols; picking a Bybit symbol loads it and streams live', async ({
    page,
  }) => {
    const fake = await fakeExchanges(page);
    await page.goto('/?symbol=BTCUSDT&tf=1h'); // real (non-demo) mode, everything faked
    await expect(page.getByTestId('drawbar')).toBeVisible();

    await openSearch(page);
    for (const id of ['all', 'binance', 'bybit', 'coinbase', 'hyperliquid', 'kraken', 'csv'])
      await expect(page.getByTestId(`source-chip-${id}`)).toBeVisible();
    await page.getByTestId('source-chip-bybit').click();
    await expect(page.getByTestId('symbol-row-bybit:ETHUSDT')).toBeVisible();
    await expect(page.getByTestId('symbol-row-binance:BTCUSDT')).toHaveCount(0);
    expect(fake.seen.some((s) => s.includes('instruments-info'))).toBe(true);

    await page.getByTestId('symbol-row-bybit:ETHUSDT').click();
    await expect(page.locator('.symbol-btn')).toContainText('ETHUSDT');
    await expect(page.locator('.symbol-btn')).toContainText('Bybit');
    await expect(page.locator('.legend-symbol')).toHaveText('ETHUSDT');
    await expect(page.locator('.live-pill')).toContainText('Live');
    expect(
      fake.seen.some(
        (s) =>
          s.includes('/v5/market/kline') &&
          s.includes('symbol=ETHUSDT') &&
          s.includes('interval=60'),
      ),
    ).toBe(true);
    expect(fake.wsUrls.some((u) => u.startsWith('wss://stream.bybit.com/v5/public/spot'))).toBe(
      true,
    );
    expect(fake.subs).toContainEqual({ op: 'subscribe', args: ['kline.60.ETHUSDT'] });
    // the selection is stored as source:symbol
    const ws = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('openwick.workspace.v1')!),
    );
    expect(ws.symbol).toBe('bybit:ETHUSDT');
  });

  test('timeframes a source lacks are greyed out with a tooltip, and selection moves to a supported one', async ({
    page,
  }) => {
    await fakeExchanges(page);
    await page.goto('/?symbol=coinbase:BTC-USD&tf=4h');
    await expect(page.getByTestId('drawbar')).toBeVisible();
    // 4h does not exist on Coinbase Exchange: URL tf is coerced to the closest (6h)
    await expect(page.getByTestId('tf-6h')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('tf-4h')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('tf-4h')).toHaveAttribute(
      'data-tip',
      /Not offered by Coinbase Exchange/,
    );
    await page.getByTestId('tf-menu-button').click();
    await expect(page.getByTestId('tf-menu-item-1s')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('tf-menu-item-1s')).toHaveAttribute(
      'title',
      /Not offered by Coinbase/,
    );
    await expect(page.getByTestId('tf-menu-item-1h')).not.toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('tf-menu-item-3d').click({ force: true });
    await expect(page.getByTestId('tf-6h')).toHaveAttribute('aria-pressed', 'true'); // click ignored
  });

  test('spot and perpetual of one exchange are two charts', async ({ page }) => {
    const fake = await fakeExchanges(page);
    await page.goto('/?symbol=bybit:ETHUSDT&tf=1h');
    await expect(page.locator('.live-pill')).toContainText('Live');
    await openSearch(page);
    await page.getByTestId('source-chip-bybit').click();
    await page.getByTestId('symbol-row-bybit:ETHUSDT.P').click();
    await expect(page.locator('.legend-symbol')).toHaveText('ETHUSDT.P');
    await expect(page.locator('.legend .source-tag')).toHaveText('Bybit');
    await expect
      .poll(() => fake.wsUrls.some((u) => u === 'wss://stream.bybit.com/v5/public/linear'))
      .toBe(true);
    const klines = fake.seen.filter((s) => s.includes('/v5/market/kline'));
    expect(klines[0]).toContain('category=spot&symbol=ETHUSDT&');
    expect(klines.at(-1)).toContain('category=linear&symbol=ETHUSDT&');
  });

  test('s&p 500 opens the index at Hyperliquid, live', async ({ page }) => {
    const fake = await fakeExchanges(page);
    await page.goto('/?symbol=bybit:ETHUSDT&tf=1h');
    await openSearch(page);
    await page.getByLabel('Search symbol').fill('s&p 500');
    await page.getByTestId('symbol-row-hyperliquid:XYZ_SP500USDC.P').click();
    await expect(page.locator('.symbol-btn')).toContainText('SPX500');
    await expect(page.locator('.legend-symbol')).toHaveText('SP500USDC.P');
    await expect(page.locator('.legend .source-tag')).toHaveText('Hyperliquid');
    await expect(page.locator('.live-pill')).toContainText('Live');
    expect(fake.seen).toContain('candleSnapshot xyz:SP500');
    expect(fake.subs).toContainEqual({
      method: 'subscribe',
      subscription: { type: 'candle', coin: 'xyz:SP500', interval: '1h' },
    });
  });

  test('the + of the watchlist opens the search, adds several and leaves the chart alone', async ({
    page,
  }) => {
    await fakeExchanges(page);
    await page.route(/api\.(binance|bitget|kraken)\.com/, (r) => r.abort());
    await page.goto('/?demo=1&symbol=BTCUSDT&tf=1h');
    await page.getByTestId('watch-add').click();
    await page.getByLabel('Search symbol').fill('eth');
    // every exchange is searched, the one that is asked for is only a word away
    await page.getByTestId('symbol-row-bybit:ETHUSDT.P').click();
    await page.getByTestId('symbol-row-bybit:ETHUSDT').click();
    await expect(page.getByTestId('watch-row-bybit:ETHUSDT.P')).toContainText('Bybit Perp');
    await expect(page.getByTestId('watch-row-bybit:ETHUSDT')).toBeVisible();
    await expect(page.locator('.legend-symbol')).toHaveText('BTCUSDT');
    // a second click takes it off again
    await page.getByTestId('symbol-row-bybit:ETHUSDT').click();
    await expect(page.getByTestId('watch-row-bybit:ETHUSDT')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByLabel('Search symbol')).toHaveCount(0);
  });

  test('watchlist supports mixed sources', async ({ page }) => {
    await fakeExchanges(page);
    await page.goto('/?demo=1&symbol=BTCUSDT&tf=1h');
    await expect(page.getByTestId('drawbar')).toBeVisible();
    await openSearch(page);
    await page.getByTestId('source-chip-bybit').click();
    await page.getByTestId('symbol-watch-bybit:ETHUSDT').click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('watch-row-bybit:ETHUSDT')).toBeVisible();
    await expect(page.getByTestId('watch-row-binance:BTCUSDT')).toBeVisible();
    await page.getByTestId('watch-row-bybit:ETHUSDT').click();
    await expect(page.locator('.symbol-btn')).toContainText('Bybit');
  });
});

test('legacy workspaces with plain Binance symbols migrate silently', async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('__seeded')) return;
    localStorage.setItem('__seeded', '1');
    localStorage.setItem(
      'openwick.workspace.v1',
      JSON.stringify({ symbol: 'SOLUSDT', timeframe: '15m', watchlist: ['BTCUSDT', 'ETHUSDT'] }),
    );
    localStorage.setItem(
      'openwick.drawings.SOLUSDT',
      JSON.stringify([
        {
          id: 'd1',
          type: 'trend',
          points: [
            { time: 1, price: 1 },
            { time: 2, price: 2 },
          ],
        },
      ]),
    );
  });
  await page.goto('/?demo=1');
  await expect(page.getByTestId('drawbar')).toBeVisible();
  await expect(page.locator('.symbol-btn')).toContainText('SOLUSDT');
  await expect(page.getByTestId('tf-15m')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('watch-row-binance:BTCUSDT')).toBeVisible();
  await page.waitForTimeout(400);
  const ws = await page.evaluate(() => JSON.parse(localStorage.getItem('openwick.workspace.v1')!));
  expect(ws.symbol).toBe('binance:SOLUSDT');
  expect(ws.watchlist).toEqual(['binance:BTCUSDT', 'binance:ETHUSDT']);
  // Drawings saved under the old name are still there, now with the exchange.
  expect(await page.evaluate(() => localStorage.getItem('openwick.drawings.SOLUSDT'))).toBeNull();
  expect(
    await page.evaluate(() => localStorage.getItem('openwick.drawings.binance:SOLUSDT')),
  ).toContain('"d1"');
});
