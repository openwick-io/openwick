import { expect, test, type Page } from '@playwright/test';

const HOUR = 3600_000;
const T0 = Date.UTC(2025, 0, 1);
const CORS = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };

const market = (baseAsset: string, contractType?: string) => ({
  symbol: `${baseAsset}USDT`,
  baseAsset,
  quoteAsset: 'USDT',
  status: 'TRADING',
  contractType,
});

/** Binance with BTC and SOL on spot, and BTC and QQQ as futures; every other exchange is down. */
async function fakeBinance(page: Page, o: { lists?: 'down'; wait?: Promise<void> } = {}) {
  await page.routeWebSocket(/^wss:\/\//, () => {});
  await page.route(/api\.(bybit|bitget|kraken|exchange\.coinbase)\.com|hyperliquid\.xyz/, (r) =>
    r.abort(),
  );
  await page.route(/f?api\.binance\.com/, async (route) => {
    const u = new URL(route.request().url());
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, headers: CORS, body: JSON.stringify(body) });
    const futures = u.host.startsWith('fapi');
    const have = futures
      ? [market('BTC', 'PERPETUAL'), market('QQQ', 'TRADIFI_PERPETUAL')]
      : [market('BTC'), market('SOL')];
    if (u.pathname.endsWith('/exchangeInfo')) {
      await o.wait;
      return o.lists === 'down' ? json({}, 451) : json({ symbols: have });
    }
    if (!have.some((m) => m.symbol === u.searchParams.get('symbol')))
      return json({ code: -1121, msg: 'Invalid symbol.' }, 400);
    return json(
      Array.from({ length: 300 }, (_, i) => [T0 + i * HOUR, '100', '105', '95', '101', '12']),
    );
  });
}

test('a name that is no market opens nothing, and the real one is found by it', async ({
  page,
}) => {
  let answer = () => {};
  await fakeBinance(page, { wait: new Promise((r) => (answer = r)) });
  await page.goto('/?symbol=BTCUSDT&tf=1h');
  await page.locator('.symbol-btn').click();
  const box = page.getByLabel('Search symbol');
  await box.fill('NASDAQ');
  await expect(page.getByText('Searching…')).toBeVisible();
  await box.press('Enter'); // faster than the lists
  await expect(page.locator('.legend-symbol')).toHaveText('BTCUSDT');
  answer();
  const row = page.getByRole('option');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Invesco QQQ (Nasdaq-100)');
  await box.fill('NASDAQUSDT');
  await expect(page.getByText('No matching symbol')).toBeVisible();
  await expect(row).toHaveCount(0);
  await box.fill('btc.p'); // completed by the app
  await expect(row.first()).toHaveAttribute('data-testid', 'symbol-row-binance:BTCUSDT.P');
  await box.fill('nasdaq');
  await box.press('Enter');
  await expect(page.locator('.legend-symbol')).toHaveText('QQQUSDT.P');
});

test('without the list of the exchange a name can still be tried', async ({ page }) => {
  await fakeBinance(page, { lists: 'down' });
  await page.goto('/?symbol=BTCUSDT&tf=1h');
  await page.locator('.symbol-btn').click();
  await page.getByLabel('Search symbol').fill('PEPE2');
  await expect(page.getByRole('option')).toContainText('Try this Binance symbol');
  await page.getByRole('option').click();
  await expect(page.locator('.err-title')).toHaveText('Could not load PEPE2USDT');
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
});

test('a chart without a market says so and searches for its own chart', async ({ page }) => {
  await fakeBinance(page);
  await page.goto('/?symbol=NASDAQUSDT&tf=1h');
  await expect(page.locator('.err-title')).toHaveText('Binance has no market called NASDAQUSDT');
  await expect(page.getByText('Use demo data')).toHaveCount(0);
  await page.getByTestId('layout-button').click();
  await page.getByTestId('layout-2h').click();
  await page.getByTestId('cell-2').click({ position: { x: 60, y: 300 } });
  await expect(page.getByTestId('cell-2')).toHaveAttribute('data-focused', 'true');
  const second = await page.getByTestId('cell-2').getAttribute('data-symbol');
  await page.getByTestId('cell-1').getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByLabel('Search symbol')).toHaveValue('NASDAQ');
  await page.getByRole('option').first().click();
  await expect(page.getByTestId('cell-1')).toHaveAttribute('data-symbol', /QQQUSDT\.P$/);
  await expect(page.getByTestId('cell-2')).toHaveAttribute('data-symbol', second!);
  await expect(page.getByTestId('cell-1').locator('.err-title')).toHaveCount(0);
});

test('nicknames can be added, renamed and turned off', async ({ page }) => {
  await fakeBinance(page);
  await page.goto('/?symbol=BTCUSDT&tf=1h');
  const open = async () => {
    await page.locator('.symbol-btn').click();
    await page.getByTestId('search-settings-open').click();
  };
  const box = page.getByLabel('Search symbol');
  await open();
  const form = page.getByTestId('nick-form');
  await page.getByTestId('nick-add').click();
  await form.getByLabel('Nickname').fill('nasdaq');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toHaveText('Pick a market.');
  await form.getByLabel('Search a market').fill('qqq');
  await page.getByTestId('nick-hit-binance:QQQUSDT.P').click();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('nick-own:NASDAQ')).toContainText('QQQUSDT.P');
  await page.getByTestId('nick-BTC').click();
  await form.getByLabel('Nickname').fill('NASDAQ');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toHaveText('NASDAQ is already a nickname.');
  await form.getByLabel('Nickname').fill('King');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('nick-BTC')).toContainText('KING');
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.symbol-btn')).toContainText('KING');

  await page.reload(); // saved
  await page.locator('.symbol-btn').click();
  await box.fill('nasdaq');
  await expect(page.getByRole('option').first()).toContainText('NASDAQ');
  await box.press('Enter');
  await expect(page.locator('.legend-symbol')).toHaveText('QQQUSDT.P');
  await expect(page.locator('.symbol-btn')).toContainText('NASDAQ');

  await open();
  await page.getByTestId('nick-BTC').click();
  await form.getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByTestId('nick-BTC')).toContainText('Bitcoin');
  await page.getByTestId('nick-own:NASDAQ').click();
  await form.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByTestId('nick-own:NASDAQ')).toHaveCount(0);
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.symbol-btn')).toContainText('QQQUSDT.P');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('the button opens the search as well', async ({ page }) => {
    await fakeBinance(page);
    await page.goto('/?symbol=NASDAQUSDT&tf=1h');
    await expect(page.getByTestId('phone-shell')).toBeVisible();
    await page.getByRole('button', { name: 'Search', exact: true }).tap();
    await expect(page.getByLabel('Search symbol')).toHaveValue('NASDAQ');
    await page.getByRole('option').first().tap();
    await expect(page.locator('.err-title')).toHaveCount(0);
  });
});
