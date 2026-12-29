import { expect, test, type Page } from '@playwright/test';
import { openApp } from './lib/app';

const start = async (page: Page) => {
  await openApp(page);
  await page.getByTestId('bottom-tab-trade').click();
  await page.getByTestId('paper-start').click();
  await expect(page.getByTestId('ticket')).toBeVisible();
};
const position = (page: Page) => page.getByTestId('position-binance:BTCUSDT');

const PERP = 'binance:BTCUSDT.P';
const futures = async (page: Page) => {
  await start(page);
  await page.getByTestId('ticket-futures').click();
  await expect(page.getByTestId('ticket-leverage')).toHaveValue('10');
};
const number = async (page: Page, id: string) =>
  Number((await page.getByTestId(id).innerText()).replace(/[^\d.]/g, ''));
const lastPrice = async (page: Page) =>
  Number((await page.getByTestId('ticket-last').innerText()).replace(/,/g, ''));
/** What the number in the size field means. */
const sizeBy = async (page: Page, unit: 'base' | 'margin' | 'quote') => {
  await page.getByTestId('ticket-unit').click();
  await page.getByTestId(`ticket-unit-${unit}`).click();
};
const canvas = (page: Page) => page.getByLabel('Price chart').first();

test.describe('paper trading', () => {
  test('a short grid: 1,000 across a range with 10x', async ({ page }) => {
    await futures(page);
    const last = await lastPrice(page);
    await page.getByTestId('ticket-grid').click();
    await page.getByTestId('ticket-from').fill((last * 1.01).toFixed(1));
    await page.getByTestId('ticket-to').fill((last * 1.2).toFixed(1));
    await page.getByTestId('ticket-count').fill('8');
    await sizeBy(page, 'quote');
    await page.getByTestId('ticket-size').fill('1000');
    // Buying the same range would be one market order, so that button says no.
    await expect(page.getByTestId('ticket-long')).toBeDisabled();
    await expect(page.getByTestId('ticket-long-why')).toContainText('below the price');
    expect(await number(page, 'ticket-value')).toBeGreaterThan(990);
    expect(await number(page, 'ticket-short-cost')).toBeLessThan(101);
    const average = await number(page, 'ticket-average');
    expect(average).toBeGreaterThan(last * 1.01);
    expect(await number(page, 'ticket-short-liquidation')).toBeGreaterThan(average);
    await page.getByTestId('ticket-short').click();
    await page.getByTestId('trade-orders').click();
    const row = page.locator('[data-testid^="grid-"]').first();
    await expect(row).toContainText('Grid, 8 orders');
    await page.locator('[data-testid^="grid-open-"]').click();
    await expect(page.locator('[data-testid^="order-price-"]')).toHaveCount(8);
    await page.locator('[data-testid^="grid-cancel-"]').click();
    await expect(page.getByText('No open orders.')).toBeVisible();
  });

  test('by cost, by nominal value and by quantity mean the same order', async ({ page }) => {
    await futures(page);
    // By cost at first: 100 of margin with 10x is a position of 1,000.
    await page.getByTestId('ticket-size').fill('100');
    expect(await number(page, 'ticket-value')).toBeGreaterThan(985);
    expect(await number(page, 'ticket-value')).toBeLessThanOrEqual(1000);
    const qty = await number(page, 'ticket-qty');
    await sizeBy(page, 'quote');
    await expect(page.getByTestId('ticket-size')).toHaveValue('');
    await page.getByTestId('ticket-size').fill('1000');
    expect(await number(page, 'ticket-long-cost')).toBeLessThan(102);
    expect(Math.abs((await number(page, 'ticket-qty')) - qty)).toBeLessThan(qty * 0.02);
    await sizeBy(page, 'base');
    await page.getByTestId('ticket-size').fill(String(qty));
    expect(await number(page, 'ticket-value')).toBeGreaterThan(980);
    // The choice is kept.
    await page.reload();
    await page.getByTestId('ticket-unit').click();
    await expect(page.getByTestId('ticket-unit-base')).toHaveAttribute('aria-checked', 'true');
  });

  test('leverage: one click on a fixed value, or typed', async ({ page }) => {
    await futures(page);
    const field = page.getByTestId('ticket-leverage');
    await field.click();
    await expect(page.getByTestId('ticket-leverage-10')).toHaveClass('active');
    await page.getByTestId('ticket-leverage-25').click();
    await expect(field).toHaveValue('25');
    await expect(page.getByTestId('ticket-leverage-25')).toHaveCount(0);
    await page.getByTestId('ticket-size').fill('100');
    expect(await number(page, 'ticket-value')).toBeGreaterThan(2450);
    // Half typed, then a fixed one: only that one counts.
    await field.click();
    await field.fill('7');
    await page.getByTestId('ticket-leverage-5').click();
    await expect(field).toHaveValue('5');
    await field.click();
    await field.fill('8');
    await field.press('Enter');
    await expect(field).toHaveValue('8');
    await expect(page.getByTestId('ticket-leverage-5')).toHaveCount(0);
    await field.click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('ticket-leverage-5')).toHaveCount(0);
  });

  test('the slider, then close half of a short from the ticket', async ({ page }) => {
    await futures(page);
    await page.getByTestId('ticket-close').click();
    await expect(page.getByTestId('ticket-available')).toHaveText('Nothing to close');
    await page.getByTestId('ticket-open').click();
    await page.getByTestId('ticket-pct-25').click();
    await expect(page.getByTestId('ticket-slider')).toHaveValue('25');
    const cost = await number(page, 'ticket-short-cost');
    expect(cost).toBeGreaterThan(2400);
    expect(cost).toBeLessThan(2510);
    await page.getByTestId('ticket-short').click();
    const row = page.getByTestId(`position-${PERP}`);
    await expect(row).toContainText('short');
    await page.getByTestId('ticket-close').click();
    await expect(page.getByTestId('ticket-available')).toContainText('BTC short');
    const all = await number(page, 'ticket-available');
    await page.getByTestId('ticket-pct-50').click();
    await expect(page.getByTestId('ticket-long')).toBeDisabled();
    await page.getByTestId('ticket-short').click();
    await expect
      .poll(async () => (await number(page, 'ticket-available')) / all)
      .toBeCloseTo(0.5, 1);
    await expect(row).toContainText('short');
  });

  test('a position: stop loss, close a part, reverse', async ({ page }) => {
    await futures(page);
    const last = await lastPrice(page);
    await sizeBy(page, 'base');
    await page.getByTestId('ticket-size').fill('0.4');
    await page.getByTestId('ticket-long').click();
    const row = page.getByTestId(`position-${PERP}`);
    await expect(row).toContainText('long');
    await expect(row).toContainText('10x isolated');
    await page.getByTestId(`protect-${PERP}`).click();
    await page
      .getByLabel('SL', { exact: true })
      .last()
      .fill((last * 0.95).toFixed(1));
    await page.getByLabel('SL', { exact: true }).last().press('Enter');
    await expect(page.getByTestId('trade-orders')).toContainText('1');
    await page.getByTestId(`more-${PERP}`).click();
    await page.getByTestId(`close-50-${PERP}`).click();
    await expect(row).toContainText('0.2');
    await page.getByTestId(`more-${PERP}`).click();
    await page.getByTestId(`reverse-${PERP}`).click();
    await expect(row).toContainText('short');
  });

  test('two labels side by side: the shifted one can still be closed', async ({ page }) => {
    await futures(page);
    await sizeBy(page, 'base');
    await page.getByTestId('ticket-size').fill('0.1');
    const last = await lastPrice(page);
    await page.getByTestId('ticket-long').click();
    await expect(page.getByTestId(`position-${PERP}`)).toBeVisible();
    await page.getByTestId('ticket-limit').click();
    await page.getByTestId('ticket-price').fill((last * 0.9985).toFixed(1));
    await page.getByTestId('ticket-size').fill('0.1');
    await page.getByTestId('ticket-long').click();
    await expect(page.getByTestId('trade-orders')).toContainText('1');
    await page.getByRole('button', { name: 'Watchlist' }).click();
    const box = (await canvas(page).boundingBox())!;
    const cursor = () => canvas(page).evaluate((c) => (c as HTMLElement).style.cursor);
    // The order is the only line that can be dragged where no label is.
    let y = 0;
    for (let at = box.y + 20; at < box.y + box.height - 40 && !y; at += 3) {
      await page.mouse.move(box.x + 120, at);
      if ((await cursor()) === 'ns-resize') y = at + 2;
    }
    expect(y).toBeGreaterThan(0);
    // From the left: the first button on this line is the cross of the shifted label.
    let hit = false;
    for (let x = box.x + 200; x < box.x + box.width - 60 && !hit; x += 4) {
      await page.mouse.move(x, y);
      hit = (await cursor()) === 'pointer';
    }
    expect(hit).toBe(true);
    await page.waitForTimeout(300); // the prices go on, the label stays
    await page.mouse.down();
    await page.mouse.up();
    await expect(page.getByTestId(`position-${PERP}`)).toBeVisible();
    await page.getByTestId('trade-orders').click();
    await expect(page.getByText('No open orders.')).toBeVisible();
  });

  test('the ticket follows a line that is dragged before the order is sent', async ({ page }) => {
    await futures(page);
    const last = await lastPrice(page);
    await sizeBy(page, 'base');
    await page.getByTestId('ticket-size').fill('0.1');
    await page.getByTestId('ticket-protect').check();
    const tp = page.getByTestId('ticket-tp');
    const price = (last * 1.01).toFixed(1);
    await tp.fill(price);
    const box = (await canvas(page).boundingBox())!;
    const cursor = () => canvas(page).evaluate((c) => (c as HTMLElement).style.cursor);
    let y = 0;
    for (let at = box.y + 20; at < box.y + box.height - 40 && !y; at += 3) {
      await page.mouse.move(box.x + 120, at);
      if ((await cursor()) === 'ns-resize') y = at + 2;
    }
    expect(y).toBeGreaterThan(0);
    await page.mouse.move(box.x + 120, y);
    await page.mouse.down();
    await page.mouse.move(box.x + 120, y - 30, { steps: 4 });
    await expect(tp).toHaveValue(price);
    await page.mouse.up();
    await expect(tp).not.toHaveValue(price);
    expect(Number(await tp.inputValue())).toBeGreaterThan(Number(price));
  });

  test('drag an order on the chart, Escape leaves it, the cross cancels it', async ({ page }) => {
    await futures(page);
    const last = await lastPrice(page);
    await sizeBy(page, 'base');
    await page.getByTestId('ticket-limit').click();
    await page.getByTestId('ticket-price').fill((last * 0.998).toFixed(1));
    await page.getByTestId('ticket-size').fill('0.1');
    await page.getByTestId('ticket-long').click();
    await page.getByTestId('trade-orders').click();
    const cell = page.locator('[data-testid^="order-price-"]');
    await expect(cell).toHaveCount(1);
    // Another tab of the panel on the right: no draft line, only the order.
    await page.getByRole('button', { name: 'Watchlist' }).click();
    const before = await cell.innerText();
    const box = (await canvas(page).boundingBox())!;
    const x = box.x + 200;
    const cursor = () => canvas(page).evaluate((c) => (c as HTMLElement).style.cursor);
    const find = async () => {
      for (let y = box.y + 20; y < box.y + box.height - 40; y += 3) {
        await page.mouse.move(x, y);
        if ((await cursor()) === 'ns-resize') return y + 2;
      }
      throw new Error('no line under the pointer');
    };
    let y = await find();
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 30, { steps: 4 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(cell).toHaveText(before);
    y = await find();
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 30, { steps: 4 });
    await page.mouse.up();
    await expect(cell).not.toHaveText(before);
    y = await find();
    let hit = false;
    for (let px = box.x + box.width - 60; px > box.x + box.width / 2 && !hit; px -= 6) {
      await page.mouse.move(px, y);
      hit = (await cursor()) === 'pointer';
    }
    expect(hit).toBe(true);
    await page.mouse.down();
    await page.mouse.up();
    await expect(page.getByText('No open orders.')).toBeVisible();
  });

  test('buy, see the position, close it', async ({ page }) => {
    await start(page);
    await expect(page.getByTestId('ticket-long')).toBeDisabled();
    await page.getByTestId('ticket-size').fill('0,5');
    await expect(page.getByTestId('ticket-long')).toHaveText('Buy');
    await page.getByTestId('ticket-long').click();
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
    await expect(page.getByTestId('ticket-long-why')).toHaveText(
      'Stop loss must be below the price',
    );
    await expect(page.getByTestId('ticket-long')).toBeDisabled();
    await page.getByTestId('ticket-sl').fill('100');
    await page.getByTestId('ticket-long').click();
    await page.getByTestId('trade-orders').click();
    const rows = page.getByTestId('trade-panel').locator('tbody tr');
    await expect(rows).toHaveCount(2);
    await rows.filter({ hasText: 'SL' }).locator('[data-testid^="order-price-"]').click();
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
    await expect(page.getByTestId('ticket-long')).toBeDisabled();
  });
});
