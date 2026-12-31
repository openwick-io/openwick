import { expect, test, type Page } from '@playwright/test';
import { openApp } from './lib/app';

/** Studio: the shared workspace (same editor, file tree and panels as openwick.io) with local projects and the local engine. Demo data, no network, no account. */

const source = (page: Page) => page.getByLabel('Source of main.star');

async function openStudio(page: Page) {
  await page.getByTestId('studio-open').click();
  await expect(page.getByTestId('studio-view')).toBeVisible();
  await expect(source(page)).toBeVisible();
}

test.describe('studio', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      // a clean Studio store for every test (but not after a reload inside one)
      if (!window.sessionStorage.getItem('studio-test-init')) {
        window.sessionStorage.setItem('studio-test-init', '1');
        window.localStorage.removeItem('openwick.studio.v1');
        window.localStorage.removeItem('ow_studio_dataset');
      }
    });
    await openApp(page, { symbol: 'BTCUSDT', tf: '1h' });
  });

  test('opens from the top bar and with Alt+S, closes again', async ({ page }) => {
    await expect(page.getByTestId('studio-view')).toHaveCount(0);
    await openStudio(page);
    await page.getByTestId('studio-close').click();
    await expect(page.getByTestId('studio-view')).toHaveCount(0);
    await page.keyboard.press('Alt+s');
    await expect(page.getByTestId('studio-view')).toBeVisible();
    await page.keyboard.press('Alt+s');
    await expect(page.getByTestId('studio-view')).toHaveCount(0);
  });

  test('EMA cross template: run on the chart candles, preview, stats and trades', async ({
    page,
  }) => {
    await openStudio(page);
    await expect(source(page)).toHaveValue(/ema\(close, param\("fast", 12\)\)/);
    // the candles on the main chart are the default test data
    await expect(page.getByTestId('studio-dataset')).toContainText('chart');
    await page.getByTestId('studio-run').click();
    await expect(page.locator('.sx-chart canvas')).toBeVisible();
    await page.getByRole('tab', { name: 'Strategy test' }).click();
    await expect(page.locator('.sx-kpis')).toContainText('Net return');
    await expect(page.locator('.sx-kpis')).toContainText('Max drawdown');
    await expect(page.locator('.sx-trades tbody tr').first()).toBeVisible();
    await expect(page.getByTestId('engine-status')).toHaveText('Local engine');
  });

  test('parameters come from param() calls and change the run', async ({ page }) => {
    await openStudio(page);
    await page.getByRole('tab', { name: 'Params' }).click();
    const fast = page.locator('#pp-fast');
    await expect(fast).toHaveValue('12');
    await page.getByRole('tab', { name: 'Strategy test' }).click();
    await page.getByTestId('studio-run').click();
    const tradesBefore = await page.locator('.sx-kpis .sx-stat').first().innerText();
    await page.getByRole('tab', { name: 'Params' }).click();
    await fast.fill('3');
    await page.getByRole('tab', { name: 'Strategy test' }).click();
    await page.getByTestId('studio-run').click();
    await expect
      .poll(async () => page.locator('.sx-kpis .sx-stat').first().innerText())
      .not.toBe(tradesBefore);
  });

  test('a mistake shows up in Problems with its line', async ({ page }) => {
    await openStudio(page);
    const ta = source(page);
    await ta.click();
    await ta.press('Control+End');
    await ta.pressSequentially('\nx = nope_function(1)\n');
    await page.getByRole('tab', { name: 'Problems' }).click();
    await expect(page.getByTestId('problem').first()).toBeVisible({ timeout: 8000 });
    await expect(page.getByTestId('problem').first()).toContainText('main.star');
  });

  test('trades go onto the main chart and can be cleared', async ({ page }) => {
    await openStudio(page);
    await expect(page.getByTestId('studio-show-markers')).toBeDisabled();
    await page.getByTestId('studio-run').click();
    await expect(page.locator('.sx-chart canvas')).toBeVisible();
    await expect(page.getByTestId('studio-show-markers')).toBeEnabled();
    await page.getByTestId('studio-show-markers').click();
    await expect(page.getByTestId('studio-clear-markers')).toBeVisible();
    await page.getByTestId('studio-clear-markers').click();
    await expect(page.getByTestId('studio-show-markers')).toBeVisible();
  });

  test('projects: new from a template, switch, rename, delete; survive a reload', async ({
    page,
  }) => {
    await openStudio(page);
    await page.getByTestId('studio-templates').click();
    await page.getByTestId('studio-template-rsi-reversion').click();
    await expect(source(page)).toHaveValue(/rsi/);
    await expect(page.getByTestId('studio-project-select').locator('option')).toHaveCount(2);

    await page.getByTitle('Rename project').click();
    await page.getByLabel('Project name').fill('My RSI');
    await page.getByLabel('Project name').press('Enter');
    await expect(page.getByTestId('studio-project-select')).toContainText('My RSI');

    await page.reload();
    await page.waitForTimeout(500);
    await openStudio(page);
    await expect(page.getByTestId('studio-project-select')).toContainText('My RSI');
    await expect(source(page)).toHaveValue(/rsi/);

    page.once('dialog', (d) => void d.accept());
    await page.getByTestId('studio-delete').click();
    await expect(page.getByTestId('studio-project-select').locator('option')).toHaveCount(1);
  });

  test('multi-file template: file tree, compiles and runs', async ({ page }) => {
    await openStudio(page);
    await page.getByTestId('studio-templates').click();
    await page.getByTestId('studio-template-trend-filter').click();
    await expect(page.locator('.sx-side')).toContainText('main.star');
    await expect(page.locator('.sx-side')).toContainText('filters.star');
    await page.getByTestId('studio-run').click();
    await expect(page.locator('.sx-chart canvas')).toBeVisible();
    await page.getByRole('tab', { name: 'Problems' }).click();
    await expect(page.getByText('No problems found.')).toBeVisible();
  });

  test('Publish asks to sign in when there is no account', async ({ page }) => {
    await openStudio(page);
    await page.getByTestId('studio-publish').click();
    await page.getByTestId('auth-connect-openwick').click({ trial: true }); // on top of the Studio, and clickable
  });

  test('Publish saves a draft and opens its page', async ({ page, context }) => {
    await context.route('https://openwick.io/**', (r) => r.fulfill({ body: 'draft page' }));
    await page.goto('/?demo=1&symbol=BTCUSDT&tf=1h&mockmarket=1');
    await openStudio(page);
    const popup = page.waitForEvent('popup');
    await page.getByTestId('studio-publish').click();
    expect((await popup).url()).toContain('/creator/listings/scr_demo');
    await expect(page.getByTestId('toast-draft')).toBeVisible();
  });
});
