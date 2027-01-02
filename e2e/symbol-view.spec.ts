import { expect, test } from '@playwright/test';

const HOUR = 3600_000;
const T0 = Date.UTC(2025, 0, 1);
const CORS = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
const PRICE: Record<string, number> = { BTCUSDT: 90_000, SOLUSDT: 150 };

test('another symbol is in view, also after the price scale was moved by hand', async ({
  page,
}) => {
  await page.routeWebSocket(/^wss:\/\//, () => {});
  await page.route(/api\.(bybit|bitget|kraken|exchange\.coinbase)\.com|hyperliquid\.xyz/, (r) =>
    r.abort(),
  );
  await page.route(/f?api\.binance\.com/, async (route) => {
    const u = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ headers: CORS, body: JSON.stringify(body) });
    if (u.pathname.endsWith('/exchangeInfo'))
      return json({
        symbols: ['BTC', 'SOL'].map((baseAsset) => ({
          symbol: `${baseAsset}USDT`,
          baseAsset,
          quoteAsset: 'USDT',
          status: 'TRADING',
        })),
      });
    const p = PRICE[u.searchParams.get('symbol') ?? ''] ?? 1;
    const bar = (i: number) => {
      const [open, close] = i % 2 ? [p, p * 1.01] : [p * 1.01, p];
      return [T0 + i * HOUR, `${open}`, `${p * 1.02}`, `${p * 0.99}`, `${close}`, '12'];
    };
    return json(Array.from({ length: 300 }, (_, i) => bar(i)));
  });
  await page.goto('/?symbol=BTCUSDT&tf=1h');
  const auto = page.getByRole('button', { name: 'auto', exact: true });
  await expect(auto).toHaveClass(/active/);
  await expect(page.locator('.legend-ohlc').first()).toContainText('90');
  const box = (await page.locator('.layout-cell canvas').first().boundingBox())!;
  const x = box.x + box.width - 20;
  const drag = async (fromX: number, dy: number) => {
    await page.mouse.move(fromX, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(fromX, box.y + 300 + dy, { steps: 5 });
    await page.mouse.up();
  };
  await drag(x, 60); // the price axis
  await expect(auto).not.toHaveClass(/active/);

  await page.locator('.symbol-btn').click();
  await page.getByLabel('Search symbol').fill('SOLUSDT');
  await page.getByTestId('symbol-row-binance:SOLUSDT').click();
  await expect(page.locator('.legend-symbol')).toHaveText('SOLUSDT');
  await expect(page.locator('.legend-ohlc').first()).toContainText('15');
  await expect(auto).toHaveClass(/active/);
});
