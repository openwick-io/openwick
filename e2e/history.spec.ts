import { expect, test, type Page } from '@playwright/test';

const HOUR = 3600_000;
const NOW = Math.floor(Date.now() / HOUR);
const CORS = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };

interface Fake {
  /** Requests for older bars. */
  older: { symbol: string; end: number }[];
  /** They wait for this. */
  gate: Promise<void> | null;
  fail: boolean;
}

/** Binance with one-hour bars of BTC and ETH since `bars` hours ago. The price is the number of the bar. */
async function fakeBinance(page: Page, bars: number): Promise<Fake> {
  const f: Fake = { older: [], gate: null, fail: false };
  await page.routeWebSocket(/^wss:\/\//, () => {});
  await page.route(/api\.(bybit|bitget|kraken|exchange\.coinbase)\.com|hyperliquid\.xyz/, (r) =>
    r.abort(),
  );
  await page.route(/f?api\.binance\.com/, async (route) => {
    const u = new URL(route.request().url());
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, headers: CORS, body: JSON.stringify(body) }).catch(() => {});
    if (!u.pathname.endsWith('/klines')) return json({ symbols: [] });
    const symbol = u.searchParams.get('symbol')!;
    const end = u.searchParams.get('endTime');
    if (end) {
      f.older.push({ symbol, end: Number(end) });
      if (f.gate) await f.gate;
      if (f.fail) return json({}, 500);
    }
    const last = end ? Math.floor(Number(end) / HOUR) : NOW;
    const add = symbol === 'ETHUSDT' ? 1e6 : 0;
    const rows = Array.from({ length: Number(u.searchParams.get('limit')) }, (_, i) => last - i)
      .filter((n) => n > NOW - bars)
      .reverse()
      .map((n) => {
        const p = String(add + 1000 + n - (NOW - bars));
        return [n * HOUR, p, p, p, p, '1'];
      });
    return json(rows);
  });
  return f;
}

const zoomOut = async (page: Page, steps: number, cell = 'cell-1') => {
  const b = (await page.getByTestId(cell).boundingBox())!;
  await page.mouse.move(b.x + b.width * 0.6, b.y + b.height * 0.4);
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, 240);
    await page.waitForTimeout(20);
  }
};
/** What the legend says about the bar under the pointer. */
const close = async (page: Page) =>
  Number(
    (await page.locator('.legend-ohlc').innerText())
      .split('C')[1]!
      .trim()
      .split(/\s/)[0]!
      .replace(/,/g, ''),
  );
const pages = (f: Fake) => new Set(f.older.map((o) => o.end)).size;

test('zooming out loads the older candles, without a jump', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const f = await fakeBinance(page, 12_000);
  await page.goto('/?symbol=BTCUSDT&tf=1h');
  await expect(page.locator('.legend-ohlc')).toBeVisible();
  await page.waitForTimeout(500);
  expect(f.older).toHaveLength(0); // enough is there
  // While they are on their way the bar under the pointer is known, and stays the same when they are there.
  let open = () => {};
  f.gate = new Promise((r) => (open = r));
  await zoomOut(page, 6);
  await expect.poll(() => f.older.length).toBeGreaterThan(0);
  await page.waitForTimeout(150);
  const box = (await page.getByTestId('cell-1').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.45, box.y + 200);
  const at = await close(page);
  open();
  f.gate = null;
  await page.waitForTimeout(600);
  expect(await close(page)).toBe(at);
  // All the way: the first bar of the market is there, and it is not asked for again and again.
  for (let i = 0; i < 6; i++) {
    await zoomOut(page, 6);
    await page.waitForTimeout(200);
  }
  const seen = pages(f);
  await zoomOut(page, 8);
  await page.waitForTimeout(300);
  expect(pages(f)).toBe(seen);
  const b = (await page.getByTestId('cell-1').boundingBox())!;
  let first = Infinity;
  for (let x = 10; x < b.width * 0.7; x += 3) {
    await page.mouse.move(b.x + x, b.y + b.height * 0.4);
    first = Math.min(first, await close(page));
  }
  expect(first).toBeLessThan(1100); // 1001 is the first bar of all
  // Longer than what is calculated in place: the average comes from another thread, and is on its bars.
  const legend = page.locator('.legend-row', { hasText: 'EMA 21' });
  await page.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.4);
  const ema = Number((await legend.locator('.legend-val').innerText()).replace(/,/g, ''));
  expect((await close(page)) - ema).toBeCloseTo(10, 1); // of a straight line: (21 - 1) / 2 behind
  expect(errors).toEqual([]);
});

test('older candles of the symbol before never land on the next one', async ({ page }) => {
  const f = await fakeBinance(page, 5000);
  await page.goto('/?symbol=BTCUSDT&tf=1h');
  await expect(page.locator('.legend-ohlc')).toBeVisible();
  let open = () => {};
  f.gate = new Promise((r) => (open = r));
  await zoomOut(page, 8);
  await expect.poll(() => f.older.length).toBeGreaterThan(0);
  await page.getByTestId(/^watch-row-(binance:)?ETHUSDT$/).click();
  await expect(page.locator('.legend-symbol')).toHaveText('ETHUSDT');
  await expect(page.locator('.legend-ohlc')).toBeVisible();
  open();
  f.gate = null;
  await zoomOut(page, 12);
  await page.waitForTimeout(500);
  const b = (await page.getByTestId('cell-1').boundingBox())!;
  for (let x = 10; x < b.width * 0.8; x += 60) {
    await page.mouse.move(b.x + x, b.y + b.height * 0.4);
    expect(await close(page)).toBeGreaterThan(1e6);
  }
});

test('replay started during a load keeps its candles', async ({ page }) => {
  const f = await fakeBinance(page, 5000);
  await page.goto('/?symbol=BTCUSDT&tf=1h');
  await expect(page.locator('.legend-ohlc')).toBeVisible();
  let open = () => {};
  f.gate = new Promise((r) => (open = r));
  await zoomOut(page, 6);
  await expect.poll(() => f.older.length).toBeGreaterThan(0);
  await page.getByTestId('replay-button').click();
  const b = (await page.getByTestId('cell-1').boundingBox())!;
  await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.4);
  await expect(page.getByTestId('replay-bar')).toBeVisible();
  const at = await close(page);
  open();
  f.gate = null;
  await page.waitForTimeout(500);
  expect(await close(page)).toBe(at);
});

test('an exchange that fails is asked now and then, not all the time', async ({ page }) => {
  const f = await fakeBinance(page, 5000);
  f.fail = true;
  await page.goto('/?symbol=BTCUSDT&tf=1h');
  await expect(page.locator('.legend-ohlc')).toBeVisible();
  await zoomOut(page, 10);
  await page.waitForTimeout(1500);
  await zoomOut(page, 10);
  expect(f.older.length).toBeLessThanOrEqual(6); // one load of a few pages
  f.fail = false;
  const before = pages(f);
  await expect.poll(() => f.older.length, { timeout: 8000 }).toBeGreaterThan(before);
  await expect(page.locator('.older-note')).toHaveCount(0);
});
