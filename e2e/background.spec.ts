import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';

const HOUR = 3600_000;
const START = Date.UTC(2026, 0, 10, 12, 30);

/** One-hour bars of a market where the price is the number of the bar, and a clock the test moves. */
async function market(page: Page) {
  const m = { now: START, sockets: [] as WebSocketRoute[], reads: 0, down: false };
  await page.clock.install({ time: START });
  await page.routeWebSocket(/^wss:\/\//, (ws) => {
    if (ws.url().includes('kline')) m.sockets.push(ws);
  });
  await page.route(/api\.(bybit|bitget|kraken|exchange\.coinbase)\.com|hyperliquid\.xyz/, (r) =>
    r.abort(),
  );
  await page.route(/f?api\.binance\.com/, async (route) => {
    const u = new URL(route.request().url());
    const headers = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
    if (!u.pathname.endsWith('/klines')) return route.fulfill({ headers, body: '{"symbols":[]}' });
    m.reads++;
    if (m.down) return route.abort();
    const last = Math.floor(Number(u.searchParams.get('endTime') ?? m.now) / HOUR);
    const n = Number(u.searchParams.get('limit'));
    const rows = Array.from({ length: n }, (_, i) => {
      const t = last - n + 1 + i;
      const p = String(t);
      return [t * HOUR, p, p, p, p, '1'];
    });
    return route.fulfill({ headers, body: JSON.stringify(rows) });
  });
  const send = (close = Math.floor(m.now / HOUR)) => {
    const t = Math.floor(m.now / HOUR);
    const k = { t: t * HOUR, o: `${t}`, h: `${t + 9}`, l: `${t}`, c: `${close}`, v: '1', x: false };
    m.sockets.at(-1)!.send(JSON.stringify({ e: 'kline', s: 'BTCUSDT', k }));
  };
  const show = (hidden: boolean) =>
    page.evaluate((h) => {
      Object.defineProperty(document, 'hidden', { value: h, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  /** Asleep: time goes by, and no timer of the page runs. */
  const sleep = async (hours: number) => {
    await show(true);
    m.now += hours * HOUR;
    await page.clock.setSystemTime(m.now);
  };
  return { m, send, sleep, show };
}

/** The prices of the bars on the chart, from left to right. */
async function prices(page: Page): Promise<number[]> {
  const b = (await page.getByTestId('cell-1').boundingBox())!;
  const seen = new Set<number>();
  for (let x = b.width * 0.55; x < b.width - 90; x += 3) {
    await page.mouse.move(b.x + x, b.y + 200);
    const t = await page.locator('.legend-ohlc').innerText();
    seen.add(Number(t.split('C')[1]!.trim().split(/\s/)[0]!.replace(/,/g, '')));
  }
  return [...seen];
}
const noHole = (l: number[]) => l.every((p, i) => !i || p === l[i - 1]! + 1);

test('back from the background, the candles in between are there', async ({ page }) => {
  const { m, send, sleep, show } = await market(page);
  await page.goto('/?symbol=BTCUSDT&tf=1h');
  await expect(page.locator('.legend-ohlc')).toBeVisible();
  await expect.poll(() => m.sockets.length).toBe(1);
  send();
  await sleep(12);
  await show(false);
  // The old connection is not trusted: a new one is opened at once, and the bars are read.
  await expect.poll(() => m.sockets.length).toBe(2);
  await expect.poll(() => m.reads).toBe(2);
  send();
  await page.waitForTimeout(500);
  const got = await prices(page);
  expect(got.at(-1)).toBe(Math.floor(m.now / HOUR));
  expect(got.length).toBeGreaterThan(30);
  expect(noHole(got)).toBe(true);
});

test('a live candle after a hole fills it, also when the network is not back yet', async ({
  page,
}) => {
  const { m, send, sleep } = await market(page);
  await page.goto('/?symbol=BTCUSDT&tf=1h');
  await expect(page.locator('.legend-ohlc')).toBeVisible();
  await expect.poll(() => m.sockets.length).toBe(1);
  send();
  // No sign of the wake-up at all but the next candle.
  await sleep(12);
  m.down = true;
  send();
  await expect.poll(() => m.reads).toBeGreaterThan(1);
  await page.waitForTimeout(300);
  expect(noHole(await prices(page))).toBe(false);
  m.down = false;
  await expect.poll(async () => noHole(await prices(page)), { timeout: 20_000 }).toBe(true);
});
