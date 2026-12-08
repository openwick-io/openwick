import { expect, test, type Page } from '@playwright/test';

/** The phone layout: same app, touch shell (bottom tabs, sheets, full-screen pages). Runs in the `phone` project. */

async function openPhone(page: Page): Promise<void> {
  await page.goto('/?demo=1&symbol=BTCUSDT&tf=1h');
  await expect(page.getByTestId('phone-shell')).toBeVisible();
  await page.waitForTimeout(500);
}

async function chartBox(page: Page) {
  const box = await page.locator('.ph-chart canvas').first().boundingBox();
  if (!box) throw new Error('chart canvas not found');
  return box;
}

test.describe('phone layout', () => {
  test('renders the phone shell instead of the desktop toolbar', async ({ page }) => {
    await openPhone(page);
    await expect(page.getByTestId('drawbar')).toHaveCount(0);
    for (const tab of ['watchlist', 'chart', 'market', 'alerts', 'menu']) {
      await expect(page.getByTestId(`ph-tab-${tab}`)).toBeVisible();
    }
  });

  test('interval sheet changes the timeframe', async ({ page }) => {
    await openPhone(page);
    await page.getByTestId('ph-timeframe').tap();
    await expect(page.getByTestId('ph-sheet-timeframe')).toBeVisible();
    await page.getByTestId('ph-tf-4h').tap();
    await expect(page.getByTestId('ph-sheet-timeframe')).toHaveCount(0);
    await expect(page.getByTestId('ph-timeframe')).toHaveText('4h');
  });

  test('two taps place a trend line', async ({ page }) => {
    await openPhone(page);
    await page.getByTestId('ph-draw').tap();
    await page.getByTestId('ph-tool-trend').tap();
    await expect(page.getByTestId('ph-tool-pill')).toBeVisible();
    const box = await chartBox(page);
    await page.touchscreen.tap(box.x + box.width * 0.2, box.y + box.height * 0.5);
    await page.waitForTimeout(100);
    await page.touchscreen.tap(box.x + box.width * 0.6, box.y + box.height * 0.3);
    // the selected drawing shows its style toolbar
    await expect(page.locator('.drawset')).toBeVisible();
  });

  test('menu pages open and the back button closes them', async ({ page }) => {
    await openPhone(page);
    await page.getByTestId('ph-tab-menu').tap();
    await expect(page.getByTestId('ph-page-menu')).toBeVisible();
    for (const id of ['signals', 'signalsLog', 'strategy', 'editor', 'objects', 'data']) {
      await page.getByTestId(`ph-menu-${id}`).tap();
      await expect(page.getByTestId(`ph-page-${id}`)).toBeVisible();
      await page.goBack();
      await expect(page.getByTestId(`ph-page-${id}`)).toHaveCount(0);
      await expect(page.getByTestId('ph-page-menu')).toBeVisible();
    }
    await page.getByTestId('ph-menu-settings').tap();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('watchlist and alerts tabs show their pages', async ({ page }) => {
    await openPhone(page);
    await page.getByTestId('ph-tab-watchlist').tap();
    await expect(page.getByTestId('ph-page-watchlist')).toBeVisible();
    await page.getByTestId('ph-tab-alerts').tap();
    await expect(page.getByTestId('ph-page-alerts')).toBeVisible();
    await page.getByTestId('ph-tab-chart').tap();
    await expect(page.getByTestId('ph-page-alerts')).toHaveCount(0);
  });

  test('marketplace opens a listing and back returns to the list', async ({ page }) => {
    await openPhone(page);
    await page.getByTestId('ph-tab-market').tap();
    const first = page.locator('[data-testid^="library-item-"] button').first();
    await first.waitFor();
    await first.tap();
    await expect(page.locator('.lib-layout.detail-open')).toHaveCount(1);
    await page.goBack();
    await expect(page.locator('.lib-layout.detail-open')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('the desktop layout can be forced on a phone', async ({ page }) => {
    await page.goto('/?demo=1&ui=desktop');
    await expect(page.getByTestId('drawbar')).toBeVisible();
    await expect(page.getByTestId('phone-shell')).toHaveCount(0);
  });
});
