import { expect, test, type Page } from '@playwright/test';
import { openApp } from './lib/app';

const start = async (page: Page) => {
  await openApp(page);
  await page.getByTestId('bottom-tab-trade').click();
  await page.getByTestId('paper-start').click();
  await expect(page.getByTestId('ticket')).toBeVisible();
};
const position = (page: Page) => page.getByTestId('position-binance:BTCUSDT');

test.describe('paper trading', () => {
  test('buy, see the position, close it', async ({ page }) => {
    await start(page);
    await expect(page.getByTestId('ticket-send')).toBeDisabled();
    await page.getByTestId('ticket-size').fill('0,5');
    await expect(page.getByTestId('ticket-send')).toHaveText('Buy 0.5 BTC · Paper');
    await page.getByTestId('ticket-send').click();
    await expect(page.getByTestId('toast-fill')).toContainText('Bought 0.5 BTC');
    await expect(position(page)).toContainText('0.5');
    await expect(page.getByTestId('ticket-size')).toHaveValue('');
    await page.reload();
    await expect(position(page)).toBeVisible();
    await page.getByTestId('close-binance:BTCUSDT').click();
    await expect(position(page)).toHaveCount(0);
    await page.getByTestId('trade-history').click();
    await expect(page.getByTestId('trade-panel').locator('tbody tr')).toHaveCount(2);
  });

  test('take profit and stop loss are placed, moved and cancelled', async ({ page }) => {
    await start(page);
    await page.getByTestId('ticket-pct-50').click();
    await page.getByTestId('ticket-protect').check();
    await page.getByTestId('ticket-tp').fill('90000');
    await page.getByTestId('ticket-sl').fill('99999');
    await expect(page.getByTestId('ticket-error')).toHaveText('Stop loss must be below the price');
    await expect(page.getByTestId('ticket-send')).toBeDisabled();
    await page.getByTestId('ticket-sl').fill('100');
    await page.getByTestId('ticket-send').click();
    await page.getByTestId('trade-orders').click();
    const rows = page.getByTestId('trade-panel').locator('tbody tr');
    await expect(rows).toHaveCount(2);
    await rows.filter({ hasText: 'SL' }).locator('.link').click();
    await page.getByLabel('New price').fill('200');
    await page.getByLabel('New price').press('Enter');
    await expect(rows.filter({ hasText: 'SL' })).toContainText('200');
    await page.getByText('Cancel all').click();
    await expect(rows).toHaveCount(0);
  });

  test('nothing is sent during a replay, and another market empties the ticket', async ({
    page,
  }) => {
    await start(page);
    await page.getByTestId('ticket-size').fill('1');
    await page.locator('[data-testid^="watch-row-"]').count();
    await page.getByRole('button', { name: 'Watchlist' }).click();
    await page.locator('[data-testid^="watch-row-"][data-testid$="ETHUSDT"]').click();
    await page.getByTestId('order-tab').click();
    await expect(page.getByTestId('ticket')).toContainText('ETHUSDT');
    await expect(page.getByTestId('ticket-size')).toHaveValue('');
    await page.getByTestId('ticket-size').fill('0.1');
    await page
      .getByRole('button', { name: /replay/i })
      .first()
      .click();
    await expect(page.getByTestId('ticket-error')).toHaveText('Replay is on.');
    await expect(page.getByTestId('ticket-send')).toBeDisabled();
  });
});
