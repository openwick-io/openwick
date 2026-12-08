import { expect, test } from '@playwright/test';
import { openApp } from './lib/app';

test('watchlist remove button does not cover the change %', async ({ page }) => {
  await openApp(page);
  const row = page.getByTestId('watch-row-binance:ETHUSDT');
  await row.hover();
  const cell = row.locator('td').nth(2);
  const btn = row.getByRole('button', { name: 'Remove binance:ETHUSDT' });
  await expect(btn).toBeVisible();
  const [a, b] = await Promise.all([cell.boundingBox(), btn.boundingBox()]);
  expect(a && b && b.x >= a.x + a.width - 1).toBe(true);
});

test('library, bottom tabs and editor are drivable by test id', async ({ page }) => {
  await openApp(page);
  await page.keyboard.press('/');
  await page.getByTestId('library-tab-all').click(); // the window opens on the Marketplace
  await expect(page.getByTestId('library-dialog')).toBeVisible();
  await page.getByTestId('library-search').fill('EMA Cross');
  await page.locator('[data-testid^="library-item-"]').first().click();
  await expect(page.getByTestId('library-add')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByTestId('bottom-tab-editor').click();
  await page
    .getByTestId('editor-source')
    .fill(
      'x = 0\nfor i in range(1000000):\n    for j in range(1000000):\n        x = x + 1\nplot("x", close)',
    );
  await page.getByTestId('editor-run').click();
  await expect(page.getByTestId('editor-status')).toContainText(/Line [234]:.*step limit/);
  await expect(page.getByTestId('bottom-tab-signals')).toBeVisible();
});

test('tab accessible name excludes the count badge', async ({ page }) => {
  await openApp(page);
  await page.keyboard.press('/');
  await page.getByTestId('library-tab-all').click(); // the window opens on the Marketplace
  await page.getByTestId('library-search').fill('EMA Cross');
  await page.locator('[data-testid^="library-item-"]').first().click();
  await page.getByTestId('library-add').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('bottom-tab-strategy').locator('.count')).toHaveText('1');
  await expect(page.getByRole('button', { name: 'Strategy', exact: true })).toBeVisible();
});
