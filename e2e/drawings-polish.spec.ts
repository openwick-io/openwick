import { expect, test, type Page } from '@playwright/test';

type D = {
  id: string;
  type: string;
  points: { time: number; price: number }[];
  color: string;
  text?: string;
  locked?: boolean;
  levelColors?: Record<string, string>;
  showLabels?: boolean;
  fillAlpha?: number;
  fontSize?: number;
  width?: number;
};

const stored = (page: Page) =>
  page.evaluate(
    () => JSON.parse(localStorage.getItem('openwick.drawings.binance:BTCUSDT') ?? '[]') as D[],
  );

async function box(page: Page) {
  const b = await page.locator('canvas').first().boundingBox();
  if (!b) throw new Error('no canvas');
  return b;
}

async function pickTool(page: Page, group: string, type: string) {
  await page.getByTestId(`draw-group-${group}`).click();
  await page.getByTestId(`draw-tool-${type}`).click();
}

/** Draw a 2-anchor tool by clicking two points (fractions of the canvas). */
async function draw2(
  page: Page,
  a: [number, number] = [0.3, 0.4],
  b: [number, number] = [0.55, 0.3],
  shift = false,
) {
  const c = await box(page);
  if (shift) await page.keyboard.down('Shift');
  for (const [fx, fy] of [a, b]) {
    await page.mouse.move(c.x + c.width * fx, c.y + c.height * fy, { steps: 3 });
    await page.mouse.down();
    await page.mouse.up();
  }
  if (shift) await page.keyboard.up('Shift');
}

test.beforeEach(async ({ page }) => {
  await page.goto('/?demo=1&symbol=BTCUSDT&tf=1h');
  await expect(page.getByTestId('drawbar')).toBeVisible();
  await page.waitForTimeout(500);
});

test('quick search finds any tool and starts it', async ({ page }) => {
  await page.keyboard.press('Control+Shift+D');
  await expect(page.getByTestId('draw-search')).toBeVisible();
  await page.getByTestId('draw-search-input').fill('spiral');
  await expect(page.getByTestId('draw-search-item-fib-spiral')).toBeVisible();
  await expect(page.getByTestId('draw-search-item-trend')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('draw-search')).toHaveCount(0);
  await draw2(page);
  await expect.poll(async () => (await stored(page)).map((d) => d.type)).toEqual(['fib-spiral']);
});

test('flyout search spans all groups', async ({ page }) => {
  await page.getByTestId('draw-group-lines').click();
  await page.getByTestId('draw-menu-search').fill('emoji');
  await expect(page.getByTestId('draw-tool-sticker')).toBeVisible();
  await expect(page.getByTestId('draw-tool-trend')).toHaveCount(0);
});

test('favourites are pinned on the toolbar and persist', async ({ page }) => {
  await page.getByTestId('draw-group-lines').click();
  await page.getByTestId('draw-star-trend').click();
  await page.getByTestId('draw-star-hline').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('draw-fav-trend')).toBeVisible();
  await expect(page.getByTestId('draw-fav-hline')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('draw-fav-trend')).toBeVisible();
  await page.getByTestId('draw-fav-trend').click();
  await draw2(page);
  await expect.poll(async () => (await stored(page)).length).toBe(1);
});

test('magnet cycles off / weak / strong and migrates the old flag', async ({ page }) => {
  const m = page.getByTestId('draw-magnet');
  await expect(m).toHaveAttribute('data-mode', 'off');
  await m.click();
  await expect(m).toHaveAttribute('data-mode', 'weak');
  await m.click();
  await expect(m).toHaveAttribute('data-mode', 'strong');
  await page.reload();
  await expect(page.getByTestId('draw-magnet')).toHaveAttribute('data-mode', 'strong');
  // an older workspace with only the boolean flag becomes "strong"
  await page.evaluate(() => {
    localStorage.removeItem('openwick.drawprefs');
    const k = Object.keys(localStorage).find((x) => x.includes('workspace')) ?? '';
    const ws = JSON.parse(localStorage.getItem(k) ?? '{}');
    ws.magnet = true;
    localStorage.setItem(k, JSON.stringify(ws));
  });
  await page.reload();
  await expect(page.getByTestId('draw-magnet')).toHaveAttribute('data-mode', 'strong');
});

test('strong magnet snaps to OHLC, off does not', async ({ page }) => {
  await pickTool(page, 'lines', 'trend');
  await draw2(page, [0.3, 0.4], [0.5, 0.45]);
  const free = await stored(page);
  await page.keyboard.press('Control+z');
  await page.getByTestId('draw-magnet').click();
  await page.getByTestId('draw-magnet').click();
  await draw2(page, [0.3, 0.4], [0.5, 0.45]);
  const snapped = (await stored(page))[0]!;
  expect(snapped.points[0]!.price).not.toBe(free[0]!.points[0]!.price);
});

test('templates and per-tool defaults', async ({ page }) => {
  await pickTool(page, 'lines', 'trend');
  await draw2(page);
  await page.getByTestId('drawing-color').fill('#ff0000');
  await page.getByTestId('drawing-width').selectOption('3');
  await page.getByTestId('drawing-more').click();
  await page.getByTestId('drawing-template-name').fill('Red');
  await page.getByTestId('drawing-template-save').click();
  await page.getByTestId('drawing-default-save').click();
  // a new trend starts with the default style
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await pickTool(page, 'lines', 'trend');
  await draw2(page, [0.35, 0.6], [0.6, 0.55]);
  await expect.poll(async () => (await stored(page)).length).toBe(2);
  const second = (await stored(page))[1]!;
  expect(second.color).toBe('#ff0000');
  expect(second.width).toBe(3);
  // change it back, then re-apply the template
  await page.getByTestId('drawing-color').fill('#00ff00');
  await page.getByTestId('drawing-more').click();
  await page.getByTestId('drawing-template-apply-Red').click();
  await expect.poll(async () => (await stored(page))[1]!.color).toBe('#ff0000');
  // templates persist
  await page.reload();
  const prefs = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('openwick.drawprefs') ?? '{}'),
  );
  expect(prefs.templates[0].name).toBe('Red');
  expect(prefs.defaults.trend.color).toBe('#ff0000');
});

test('right-click menu: duplicate, copy/paste, z-order, lock, delete', async ({ page }) => {
  await pickTool(page, 'lines', 'trend');
  await draw2(page);
  const c = await box(page);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const mid = { x: c.x + c.width * 0.425, y: c.y + c.height * 0.35 };
  await page.mouse.click(mid.x, mid.y, { button: 'right' });
  await expect(page.getByTestId('drawing-menu')).toBeVisible();
  await page.getByTestId('drawing-menu-duplicate').click();
  await expect.poll(async () => (await stored(page)).length).toBe(2);

  // Ctrl+D and Ctrl+C / Ctrl+V on the selected (copy) drawing
  await page.keyboard.press('Control+d');
  await expect.poll(async () => (await stored(page)).length).toBe(3);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect.poll(async () => (await stored(page)).length).toBe(4);

  // z-order via the settings bar: send the selected drawing to the back
  const before = (await stored(page)).map((d) => d.id);
  await page.getByTestId('drawing-more').click();
  await page.getByTestId('drawing-back').click();
  const after = (await stored(page)).map((d) => d.id);
  expect(after[0]).toBe(before[before.length - 1]);

  // lock: the drawing cannot be dragged any more
  await page.getByTestId('drawing-lock').click();
  const locked = (await stored(page))[0]!;
  expect(locked.locked).toBe(true);
  await page.keyboard.press('ArrowRight');
  expect((await stored(page))[0]!.points).toEqual(locked.points);
  await page.getByTestId('drawing-lock').click();

  // delete + undo still work
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await stored(page)).length).toBe(3);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await stored(page)).length).toBe(4);
});

test('arrow keys nudge the selected drawing by one bar', async ({ page }) => {
  await pickTool(page, 'lines', 'trend');
  await draw2(page);
  const a = (await stored(page))[0]!;
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(async () => (await stored(page))[0]!.points[0]!.time - a.points[0]!.time)
    .toBe(3_600_000);
  await page.keyboard.press('ArrowUp');
  await expect
    .poll(async () => (await stored(page))[0]!.points[0]!.price > a.points[0]!.price)
    .toBe(true);
});

test('Shift constrains the angle to 15 degrees', async ({ page }) => {
  await pickTool(page, 'lines', 'trend');
  // 5px off horizontal: with Shift the second anchor lands on the same price
  const c = await box(page);
  await page.keyboard.down('Shift');
  await page.mouse.move(c.x + 300, c.y + 200, { steps: 3 });
  await page.mouse.down();
  await page.mouse.up();
  await page.mouse.move(c.x + 500, c.y + 205, { steps: 3 });
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const d = (await stored(page)).find((x) => x.type === 'trend');
  expect(d).toBeTruthy();
  expect(Math.abs(d!.points[1]!.price - d!.points[0]!.price)).toBeLessThan(1e-6);
});

test('fib: per-level colour, label visibility, fill opacity, font size', async ({ page }) => {
  await pickTool(page, 'fib', 'fib');
  await draw2(page);
  await page.getByTestId('drawing-levels').click();
  await page.getByTestId('drawing-level-color-0.5').fill('#123456');
  await page.getByTestId('drawing-levels').click();
  await page.getByTestId('drawing-labels').click();
  await page.getByTestId('drawing-fill').fill('50');
  await expect
    .poll(async () => {
      const d = (await stored(page))[0]!;
      return [d.levelColors?.['0.5'], d.showLabels, d.fillAlpha];
    })
    .toEqual(['#123456', false, 0.5]);
});

test('text size and sticker picker', async ({ page }) => {
  await pickTool(page, 'text', 'sticker');
  const c = await box(page);
  await page.mouse.click(c.x + c.width * 0.4, c.y + c.height * 0.4);
  await page.getByTestId('drawing-sticker-3').click();
  await page.getByTestId('drawing-font-size').selectOption('48');
  await expect
    .poll(async () => {
      const d = (await stored(page))[0]!;
      return [d.type, d.text, d.fontSize];
    })
    .toEqual(['sticker', '🐂', 48]);
  await page.screenshot({ path: 'test-results/drawings-polish/sticker.png', clip: c });
});

test('bars pattern and ghost feed project candles', async ({ page }) => {
  for (const type of ['bars-pattern', 'ghost-feed']) {
    await pickTool(page, 'projection', type);
    await draw2(page, [0.2, 0.5], [0.4, 0.5]);
    const c = await box(page);
    await page.mouse.move(c.x + c.width * 0.6, c.y + c.height * 0.3, { steps: 3 });
    await page.mouse.down();
    await page.mouse.up();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
  await expect
    .poll(async () => (await stored(page)).map((d) => d.type))
    .toEqual(['bars-pattern', 'ghost-feed']);
});
