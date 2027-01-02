import { expect, test } from '@playwright/test';
import { chooseTool, clickPoints, openApp, selectTimeframe } from './lib/app';

test.describe('timeframes', () => {
  test('every Binance timeframe is selectable from the menu', async ({ page }) => {
    await openApp(page);
    const all = [
      '1s',
      '1m',
      '3m',
      '5m',
      '15m',
      '30m',
      '1h',
      '2h',
      '4h',
      '6h',
      '8h',
      '12h',
      '1d',
      '3d',
      '1w',
      '1M',
    ];
    for (const tf of all) {
      await selectTimeframe(page, tf);
      await expect(page.getByTestId(`tf-${tf}`)).toHaveAttribute('aria-pressed', 'true');
    }
  });

  test('any interval can be typed, stays in the toolbar and can be removed', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('tf-menu-button').click();
    await page.getByTestId('tf-own').fill('2y');
    await page.getByTestId('tf-own').press('Enter');
    await expect(page.getByRole('alert')).toContainText('45m, 10h, 2d');
    await page.getByTestId('tf-own').fill('45');
    await page.getByTestId('tf-own-add').click();
    await expect(page.getByTestId('tf-45m')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('tf-own')).toBeHidden();
    await page.getByTestId('tf-1h').click();
    await page.reload();
    await expect(page.getByTestId('tf-45m')).toBeVisible();
    await page.getByTestId('tf-menu-button').click();
    await page.getByTestId('tf-star-45m').click();
    await expect(page.getByTestId('tf-45m')).toHaveCount(0);
  });

  test('pinning a timeframe adds a toolbar button and survives reload', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('tf-menu-button').click();
    await page.getByTestId('tf-star-30m').click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('tf-30m')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('tf-30m')).toBeVisible();
  });
});

test.describe('chart', () => {
  test('no symbol watermark is painted behind the candles', async ({ page }) => {
    await openApp(page);
    await expect(page.getByText('BTC/USDT · 1H')).toHaveCount(0);
  });

  test('a fib retracement can be drawn, restyled and deleted', async ({ page }) => {
    await openApp(page);
    await chooseTool(page, 'fib');
    await clickPoints(page, [
      [0.3, 0.5],
      [0.6, 0.2],
    ]);
    await expect(page.getByTestId('drawing-settings')).toBeVisible();
    await page.getByTestId('drawing-levels').click();
    await page.getByTestId('drawing-level-1.618').check();
    await page.getByTestId('drawing-dash').selectOption('dashed');
    await page.getByTestId('drawing-delete').click();
    await expect(page.getByTestId('drawing-settings')).toHaveCount(0);
  });
});
