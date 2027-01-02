import { expect, test, type Page } from '@playwright/test';

/** The side panel (watchlist, order ticket, …) and the panel below the chart can be resized. */
const size = async (page: Page, css: string) => (await page.locator(css).boundingBox())!;
async function drag(page: Page, id: string, dx: number, dy: number) {
  const b = (await page.getByTestId(id).boundingBox())!;
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2);
  await page.mouse.move(x + dx, y + dy);
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 800 });
  await page.goto('/?demo=1&symbol=BTCUSDT&tf=1h');
  await expect(page.locator('.sidebar')).toBeVisible();
});

test('the side panel: drag, kept for every tab and after a restart, double-click resets', async ({
  page,
}) => {
  const chart = await size(page, '.layout-grid');
  await drag(page, 'resize-side', -120, 0);
  expect((await size(page, '.sidebar')).width).toBe(420);
  expect((await size(page, '.layout-grid')).width).toBe(chart.width - 120);
  await page.getByTestId('bottom-tab-trade').click(); // opens the order ticket
  expect((await size(page, '.sidebar')).width).toBe(420);
  await page.reload();
  await expect(page.locator('.sidebar')).toBeVisible();
  expect((await size(page, '.sidebar')).width).toBe(420);
  // Neither the panel nor the chart can disappear.
  await drag(page, 'resize-side', -1200, 0);
  expect((await size(page, '.layout-grid')).width).toBeGreaterThanOrEqual(300);
  await drag(page, 'resize-side', 1200, 0);
  expect((await size(page, '.sidebar')).width).toBe(260);
  // A smaller window leaves room for the chart.
  await drag(page, 'resize-side', -400, 0);
  await page.setViewportSize({ width: 900, height: 800 });
  expect((await size(page, '.layout-grid')).width).toBeGreaterThanOrEqual(300);
  await page.setViewportSize({ width: 1300, height: 800 });
  await page.getByTestId('resize-side').dblclick();
  expect((await size(page, '.sidebar')).width).toBe(300);
});

test('the panel below the chart: drag and arrow keys; the editor has its own height', async ({
  page,
}) => {
  await drag(page, 'resize-bottom', 0, -90);
  expect((await size(page, '.bottom')).height).toBe(300);
  await page.getByTestId('resize-bottom').focus();
  await page.keyboard.press('ArrowUp');
  expect((await size(page, '.bottom')).height).toBe(316);
  await page.getByTestId('bottom-tab-editor').click();
  expect((await size(page, '.bottom')).height).toBe(340);
  await page.getByTestId('bottom-tab-signals').click();
  expect((await size(page, '.bottom')).height).toBe(316);
  await drag(page, 'resize-bottom', 0, -900);
  expect((await size(page, '.layout-grid')).height).toBeGreaterThanOrEqual(150);
});
