import { expect, test } from '@playwright/test';
import { openApp } from './lib/app';

test('another market can be compared, hidden and removed, and stays after a reload', async ({
  page,
}) => {
  await openApp(page, { tf: '1h' });
  await page.getByTestId('compare-open').click();
  await page.getByLabel('Search symbol').fill('ethusdt');
  await page.getByTestId('symbol-row-binance:ETHUSDT').click();
  const row = page.locator('.legend-row.study', { hasText: 'ETHUSDT · Binance' });
  await expect(row.locator('.legend-val')).toHaveText(/\d/);
  const scale = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('openwick.workspace.v1')!).scaleMode);
  await expect.poll(scale).toBe('percent');
  await page.reload();
  await expect(row.locator('.legend-val')).toHaveText(/\d/);
  await row.hover();
  await row.getByRole('button', { name: 'Hide' }).click();
  await expect(row.locator('.legend-val')).toHaveCount(0);
  await row.hover();
  await row.getByRole('button', { name: 'Remove' }).click();
  await expect(row).toHaveCount(0);
  await expect.poll(scale).toBe('linear');
  await page.keyboard.press('Control+z');
  await expect(row).toHaveCount(1);
  await expect.poll(scale).toBe('percent');
  await page.keyboard.press('Control+y');
  await expect(row).toHaveCount(0);
  await expect.poll(scale).toBe('linear');
});

test('the market of the chart itself is not compared', async ({ page }) => {
  await openApp(page, { tf: '1h' });
  await page.getByTestId('compare-open').click();
  await page.getByLabel('Search symbol').fill('btcusdt');
  await page.getByTestId('symbol-row-binance:BTCUSDT').click();
  await expect(page.getByText('This market is already on the chart.')).toBeVisible();
});
