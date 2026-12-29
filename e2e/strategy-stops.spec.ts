import { expect, test } from '@playwright/test';
import { openApp } from './lib/app';

/** Trades that end at a stop or target count in the tests of the Strategy tab and the Studio. Demo data. */

test('the Strategy tab lists stop exits', async ({ page }) => {
  await openApp(page, { symbol: 'BTCUSDT', tf: '1h' });
  await page.keyboard.press('/');
  await page.getByTestId('library-tab-all').click();
  await page.getByTestId('library-search').fill('EMA Cross');
  await page.locator('[data-testid^="library-item-"]').first().click();
  await page.getByTestId('library-add').click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Strategy', exact: true }).click();
  const panel = page.locator('.strategy-panel');
  await expect(panel).toContainText('with stops and targets');
  await expect(panel.locator('tbody tr', { hasText: 'Left at the stop' }).first()).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/tab.png` });
});

test('the Studio counts a stop and names it in the trade list', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.removeItem('openwick.studio.v1'));
  await openApp(page, { symbol: 'BTCUSDT', tf: '1h' });
  await page.getByTestId('studio-open').click();
  await page
    .getByLabel('Source of main.star')
    .fill('signal(5, "buy", stop=low[6])\nplot("Close", close)\n');
  await page.keyboard.press('Control+Enter');
  await page.getByRole('tab', { name: /test/i }).click();
  await expect(page.locator('.sx-trades tbody tr')).toHaveCount(1);
  await expect(page.locator('.sx-trades tbody tr').first()).toContainText('stop');
  await expect(page.locator('.sx-kpis .sx-stat').first()).toContainText('1');
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/studio.png` });
});
