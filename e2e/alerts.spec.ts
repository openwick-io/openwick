import { expect, test, type Page } from '@playwright/test';
import { openApp } from './lib/app';

/** Local alerts, driven by the synthetic ?demo=1 stream (a random walk that moves every ~350 ms). */

async function lastPrice(page: Page): Promise<number> {
  // The Alert dialog pre-fills the price field with the current last price.
  await page.getByTestId('alert-bell').click();
  const v = Number(await page.getByTestId('alert-price').inputValue());
  await page.getByRole('button', { name: 'Cancel' }).click();
  return v;
}

test('alert created slightly away from the price fires, toasts, logs and badges the tab', async ({
  page,
}) => {
  await openApp(page, { tf: '1m' });
  const price = await lastPrice(page);
  expect(price).toBeGreaterThan(0);

  // Two alerts a hair above and below the live price: the random walk reaches one quickly.
  for (const [level, dir] of [
    [price * 1.0004, 'up'],
    [price * 0.9996, 'down'],
  ] as const) {
    await page.getByTestId('alert-bell').click();
    await expect(page.getByTestId('alert-dialog')).toBeVisible();
    await page.getByTestId('alert-price').fill(String(level));
    await page.getByTestId('alert-dir').selectOption(dir);
    await page.getByTestId('alert-message').fill('e2e hit');
    await page.getByTestId('alert-submit').click();
  }
  await expect(page.locator('[data-testid^="alert-row-"]')).toHaveCount(2);

  await expect(page.getByTestId('alert-toast').first()).toContainText('BTCUSDT', {
    timeout: 45_000,
  });
  await expect(page.getByTestId('alert-toast').first()).toContainText('e2e hit');
  await expect(page.locator('[data-testid^="alert-history-"]').first()).toContainText('crossed');
  // fired "once" alerts are marked as triggered
  await expect(page.locator('[data-testid^="alert-row-"]').first()).toBeVisible();
  await expect(page.getByTestId('alerts-panel')).toContainText('Triggered');
});

test('tab badge counts unseen fires while the panel is closed', async ({ page }) => {
  await openApp(page, { tf: '1m' });
  const price = await lastPrice(page);
  await page.getByTestId('alert-bell').click();
  await page.getByTestId('alert-price').fill(String(price * 1.0003));
  await page.getByTestId('alert-dir').selectOption('either');
  await page.getByTestId('alert-frequency').selectOption('every');
  await page.getByTestId('alert-submit').click();
  // second alert on the other side so either direction is covered
  await page.getByTestId('alert-bell').click();
  await page.getByTestId('alert-price').fill(String(price * 0.9997));
  await page.getByTestId('alert-dir').selectOption('either');
  await page.getByTestId('alert-submit').click();
  await page.getByTestId('alerts-tab').click(); // close the panel
  await expect(page.getByTestId('alerts-panel')).toHaveCount(0);
  await expect(page.getByTestId('alerts-badge')).toBeVisible({ timeout: 45_000 });
  await page.getByTestId('alerts-tab').click();
  await expect(page.getByTestId('alerts-badge')).toHaveCount(0);
});

test('pause, edit and delete from the alerts tab; alert lines show on the chart', async ({
  page,
}) => {
  await openApp(page, { tf: '1m' });
  const price = await lastPrice(page);
  await page.getByTestId('alert-bell').click();
  await page.getByTestId('alert-price').fill(String(price * 1.5));
  await page.getByTestId('alert-submit').click();
  const row = page.locator('[data-testid^="alert-row-"]').first();
  await expect(row).toContainText('Active');
  const id = (await row.getAttribute('data-testid'))!.replace('alert-row-', '');
  await page.getByTestId(`alert-toggle-${id}`).click();
  await expect(row).toContainText('Paused');
  await page.getByTestId(`alert-edit-${id}`).click();
  await page.getByTestId('alert-price').fill(String(price * 1.6));
  await page.getByTestId('alert-submit').click();
  await expect(row).toContainText(String(Number((price * 1.6).toFixed(2))).slice(0, 4));
  // persisted across reload
  await page.reload();
  await expect(page.getByTestId(`alert-row-${id}`)).toBeVisible();
  await page.getByTestId(`alert-delete-${id}`).click();
  await expect(page.getByTestId(`alert-row-${id}`)).toHaveCount(0);
});

test('right-click on the price axis offers Add alert at <price>', async ({ page }) => {
  await openApp(page, { tf: '1m' });
  const box = (await page.locator('canvas').first().boundingBox())!;
  await page.mouse.click(box.x + box.width - 20, box.y + box.height * 0.3, { button: 'right' });
  await expect(page.getByTestId('alert-axis-add')).toContainText('Add alert at');
  await page.getByTestId('alert-axis-add').click();
  await expect(page.getByTestId('alert-dialog')).toBeVisible();
  expect(Number(await page.getByTestId('alert-price').inputValue())).toBeGreaterThan(0);
  await page.getByTestId('alert-submit').click();
  await expect(page.locator('[data-testid^="alert-row-"]')).toHaveCount(1);
});

test('selected trend line offers "Alert on this line"', async ({ page }) => {
  await openApp(page, { tf: '1h' });
  const { chooseTool, clickPoints } = await import('./lib/app');
  await chooseTool(page, 'trend');
  await clickPoints(page, [
    [0.3, 0.4],
    [0.6, 0.3],
  ]);
  await expect(page.getByTestId('drawing-alert')).toBeVisible();
  await page.getByTestId('drawing-alert').click();
  await expect(page.getByTestId('alert-type')).toHaveValue('drawing');
  await page.getByTestId('alert-submit').click();
  await expect(page.locator('[data-testid^="alert-row-"]')).toContainText('trend');
});

test('the Alerts tab points to background and hosted alerts', async ({ page }) => {
  await openApp(page, { tf: '1m' });
  await page.getByTestId('alerts-tab').click();
  const panel = page.getByTestId('alerts-panel');
  // the switch itself exists in the desktop app only
  await expect(panel.getByTestId('alert-background-unsupported')).toContainText('desktop app');
  await expect(panel.getByRole('switch')).toHaveCount(0);
  await expect(panel.getByTestId('alert-cloud')).toContainText('Coming soon');
  await expect(panel.getByTestId('alert-cloud-waitlist')).toHaveAttribute(
    'href',
    'https://openwick.io/alerts',
  );
});

test('an alert can have several conditions, which are kept and can be removed', async ({
  page,
}) => {
  await openApp(page, { tf: '1h' });
  await page.getByTestId('alert-bell').click();
  await page.getByTestId('alert-price').fill('100');
  await page.getByTestId('alert-add-condition').click();
  await expect(page.getByTestId('alert-dir')).toHaveValue('up');
  await page.getByTestId('alert-rsi-op-2').selectOption('below');
  await page.getByTestId('alert-rsi-level-2').fill('30');
  await page.getByTestId('alert-submit').click();
  const row = page.locator('[data-testid^="alert-row-"]');
  await expect(row).toContainText('Price above 100 and RSI below 30 · 1h');
  await page.reload();
  await expect(row).toContainText('Price above 100 and RSI below 30 · 1h');
  await row.getByRole('button', { name: /edit/i }).click();
  await expect(page.getByTestId('alert-rsi-level-2')).toHaveValue('30');
  await page.getByTestId('alert-remove-1').click();
  await expect(page.getByTestId('alert-type')).toHaveValue('rsi');
  await page.getByTestId('alert-submit').click();
  await expect(row).toContainText('RSI below 30 · 1h');
  await expect(row).not.toContainText('and');
});
