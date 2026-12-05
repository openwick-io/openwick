import { expect, test } from '@playwright/test';
import { openApp } from './lib/app';

/** Studio: the local strategy lab. Demo data, no network, no account. */
test.describe('studio', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      // a clean Studio store for every test
      if (!window.sessionStorage.getItem('studio-test-init')) {
        window.sessionStorage.setItem('studio-test-init', '1');
        window.localStorage.removeItem('openwick.studio.v1');
      }
    });
    await openApp(page, { symbol: 'BTCUSDT', tf: '1h' });
  });

  test('opens from the top bar and with Alt+S, closes again', async ({ page }) => {
    await expect(page.getByTestId('studio-view')).toHaveCount(0);
    await page.getByTestId('studio-open').click();
    await expect(page.getByTestId('studio-view')).toBeVisible();
    await expect(page.getByTestId('studio-editor')).toBeVisible();
    await page.getByTestId('studio-close').click();
    await expect(page.getByTestId('studio-view')).toHaveCount(0);
    await page.keyboard.press('Alt+s');
    await expect(page.getByTestId('studio-view')).toBeVisible();
    await page.keyboard.press('Alt+s');
    await expect(page.getByTestId('studio-view')).toHaveCount(0);
  });

  test('EMA cross template: run, stats, trades, params re-run, export', async ({ page }) => {
    await page.getByTestId('studio-open').click();
    await page.getByTestId('studio-templates').click();
    await page.getByTestId('studio-template-ema-cross').click();
    await expect(page.getByTestId('studio-source')).toHaveValue(
      /ema\(close, param\("fast", 12\)\)/,
    );
    await expect(page.getByTestId('studio-param-fast')).toHaveValue('12');

    await page.getByTestId('studio-run').click();
    for (const s of [
      'net-return',
      'win-rate',
      'profit-factor',
      'max-drawdown',
      'trades',
      'sharpe',
      'exposure',
    ])
      await expect(page.getByTestId(`studio-stat-${s}`)).toBeVisible();
    await expect(page.getByTestId('studio-equity-canvas')).toBeVisible();
    const trades = page.getByTestId('studio-stat-trades').locator('b');
    const before = await trades.textContent();
    expect(Number(before)).toBeGreaterThan(0);
    await expect(page.getByTestId('studio-trades').locator('tbody tr').first()).toBeVisible();

    // live re-run on a parameter change
    await page.getByTestId('studio-param-fast').fill('3');
    await expect(page.getByTestId('studio-param-fast')).toHaveValue('3');
    await expect.poll(async () => trades.textContent()).not.toBe(before);

    // fees reduce the net return
    const net = async () =>
      Number(
        (
          (await page.getByTestId('studio-stat-net-return').locator('b').textContent()) ?? ''
        ).replace(/[^0-9.-]/g, ''),
      );
    const free = await (async () => {
      await page.getByTestId('studio-fee').fill('0');
      await page.getByTestId('studio-slippage').fill('0');
      await expect.poll(net).not.toBeNaN();
      await page.waitForTimeout(700);
      return net();
    })();
    await page.getByTestId('studio-fee').fill('1');
    await page.waitForTimeout(900);
    expect(await net()).toBeLessThan(free);

    // selecting a trade does not break the view; CSV export downloads
    await page.getByTestId('studio-trades').locator('tbody tr').first().click();
    const dl = page.waitForEvent('download');
    await page.getByTestId('studio-export-csv').click();
    expect((await dl).suggestedFilename()).toMatch(/trades\.csv$/);
  });

  test('diagnostics point at the line and column of a mistake', async ({ page }) => {
    await page.getByTestId('studio-open').click();
    const ta = page.getByTestId('studio-source');
    await ta.fill('# kind: strategy\nfast = ema(close, 5)\nx = fsat + 1\n');
    const d = page.getByTestId('studio-diagnostic');
    await expect(d).toBeVisible();
    await expect(d).toContainText('3:5');
    await expect(d).toContainText('fsat');
  });

  test('autocomplete offers engine builtins', async ({ page }) => {
    await page.getByTestId('studio-open').click();
    const ta = page.getByTestId('studio-source');
    await ta.fill('x = bba');
    await ta.press('End');
    await ta.pressSequentially('n');
    await expect(page.getByTestId('studio-ac-bbands')).toBeVisible();
    await ta.press('Enter');
    await expect(ta).toHaveValue('x = bbands()');
  });

  test('optimisation: grid search with ranking, apply a row; walk-forward reports OOS', async ({
    page,
  }) => {
    await page.getByTestId('studio-open').click();
    await page.getByTestId('studio-run').click();
    await expect(page.getByTestId('studio-stat-trades')).toBeVisible();

    await page.getByTestId('studio-tab-optimize').click();
    await page.getByTestId('studio-sweep-fast').check();
    await page.getByTestId('studio-sweep-fast-from').fill('5');
    await page.getByTestId('studio-sweep-fast-to').fill('13');
    await page.getByTestId('studio-sweep-fast-step').fill('4');
    await page.getByTestId('studio-sweep-slow').check();
    await page.getByTestId('studio-sweep-slow-from').fill('20');
    await page.getByTestId('studio-sweep-slow-to').fill('40');
    await page.getByTestId('studio-sweep-slow-step').fill('10');
    await expect(page.getByTestId('studio-grid-size')).toHaveText('9 combinations');
    await page.getByTestId('studio-optimize-run').click();
    await expect(page.getByTestId('studio-opt-summary')).toContainText('9 runs', {
      timeout: 30_000,
    });
    const rows = page.getByTestId('studio-opt-results').locator('tbody tr');
    await expect(rows).toHaveCount(9);
    // best first
    const firstNet = Number(await rows.nth(0).locator('td').nth(3).textContent());
    const lastNet = Number(await rows.nth(8).locator('td').nth(3).textContent());
    expect(firstNet).toBeGreaterThanOrEqual(lastNet);
    // apply the winner
    const fast = (await rows.nth(0).locator('td').nth(1).textContent()) ?? '';
    await rows.nth(0).click();
    await expect(page.getByTestId('studio-param-fast')).toHaveValue(fast);

    // walk-forward uses the same ticked parameters
    await page.getByTestId('studio-tab-wf').click();
    await page.getByTestId('studio-wf-folds-input').fill('3');
    await page.getByTestId('studio-wf-run').click();
    await expect(page.getByTestId('studio-wf-summary')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('studio-wf-stat-oos-return')).toBeVisible();
    await expect(page.getByTestId('studio-wf-table').locator('tbody tr')).toHaveCount(3);
  });

  test('cancelling an optimisation stops it', async ({ page }) => {
    await page.getByTestId('studio-open').click();
    await page.getByTestId('studio-tab-optimize').click();
    await page.getByTestId('studio-sweep-fast').check();
    await page.getByTestId('studio-sweep-fast-from').fill('2');
    await page.getByTestId('studio-sweep-fast-to').fill('60');
    await page.getByTestId('studio-sweep-fast-step').fill('1');
    await page.getByTestId('studio-sweep-slow').check();
    await page.getByTestId('studio-sweep-slow-from').fill('10');
    await page.getByTestId('studio-sweep-slow-to').fill('40');
    await page.getByTestId('studio-sweep-slow-step').fill('1');
    await page.getByTestId('studio-optimize-run').click();
    await expect(page.getByTestId('studio-opt-progress')).toBeVisible();
    await page.getByTestId('studio-cancel').click();
    await expect(page.getByTestId('studio-opt-summary')).toContainText('Cancelled');
  });

  test('multi-file template compiles and runs; Studio state survives a reload', async ({
    page,
  }) => {
    await page.getByTestId('studio-open').click();
    await page.getByTestId('studio-templates').click();
    await page.getByTestId('studio-template-trend-filter').click();
    await expect(page.getByTestId('studio-file-lib/filters.star')).toBeVisible();
    await page.getByTestId('studio-run').click();
    await expect(page.getByTestId('studio-stat-trades')).toBeVisible();
    await expect(page.getByTestId('studio-diagnostics-ok')).toBeVisible();
    await page.getByTestId('studio-project-name').fill('My persisted lab');
    await page.waitForTimeout(600);
    await page.reload();
    await page.getByTestId('studio-open').click();
    await expect(page.getByTestId('studio-project-name')).toHaveValue('My persisted lab');
  });
});
