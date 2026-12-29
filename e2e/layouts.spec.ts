import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { chooseTool, openApp } from './lib/app';

const cell = (page: Page, n: number) => page.getByTestId(`cell-${n}`);
const cells = (page: Page) => page.locator('[data-testid^="cell-"]');
const box = async (page: Page, n: number) => (await cell(page, n).boundingBox())!;
const tool = async (page: Page, n: number, name: string) => {
  await cell(page, n).hover({ position: { x: 60, y: 90 } });
  await page.getByTestId(`chart-${name}-${n}`).click();
};
async function drag(page: Page, from: [number, number], to: [number, number]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 });
  await page.mouse.move(...to, { steps: 4 });
}
const drawings = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('openwick.drawings.'))
      .flatMap((k) => JSON.parse(localStorage.getItem(k) ?? '[]') as { id: string }[]),
  );

test.describe('custom layouts', () => {
  test('charts are added, closed and kept after a reload, without rebuilding the others', async ({
    page,
  }) => {
    await openApp(page);
    await cell(page, 1).evaluate((e) => (e.querySelector('canvas')!.dataset.mark = 'one'));
    await tool(page, 1, 'split-right');
    await expect(cells(page)).toHaveCount(2);
    await expect(cell(page, 2)).toHaveAttribute('data-focused', 'true');
    await expect(cell(page, 2)).toHaveAttribute('data-symbol', /BTCUSDT/);
    await tool(page, 2, 'split-down');
    await tool(page, 1, 'split-down');
    await expect(cells(page)).toHaveCount(4);
    await expect(page.locator('canvas[data-mark="one"]')).toHaveCount(1);
    const [a, b] = [await box(page, 1), await box(page, 4)];
    expect(b.y).toBeGreaterThan(a.y + a.height - 1);
    await cell(page, 3).evaluate((e) => (e.querySelector('canvas')!.dataset.mark = 'three'));
    await tool(page, 1, 'close'); // the first chart can go like any other
    await expect(cells(page)).toHaveCount(3);
    await expect(page.locator('canvas[data-mark="three"]')).toHaveCount(1);
    await page.reload();
    await expect(cells(page)).toHaveCount(3);
    await expect(cell(page, 1)).toHaveCount(0);
  });

  test('every divider resizes on its own, stops at a minimum and is remembered', async ({
    page,
  }) => {
    await openApp(page);
    await page.getByTestId('layout-button').click();
    await page.getByTestId('layout-4').click();
    await page.keyboard.press('Escape');
    const before = await box(page, 3);
    const d = (await page.getByTestId('layout-divider-a').boundingBox())!;
    const [x, y] = [d.x + d.width / 2, d.y + d.height / 2];
    await drag(page, [x, y], [x - 150, y]);
    await page.mouse.up();
    const one = await box(page, 1);
    expect(Math.abs(before.width - 150 - one.width)).toBeLessThan(4);
    expect((await box(page, 3)).width).toBeCloseTo(before.width, 0);
    await drag(page, [x - 150, y], [0, y]);
    await page.mouse.up();
    expect((await box(page, 1)).width).toBeGreaterThan(150);
    const kept = await box(page, 1);
    await page.reload();
    expect((await box(page, 1)).width).toBeCloseTo(kept.width, 0);
    // Escape puts it back
    const e = (await page.getByTestId('layout-divider-root').boundingBox())!;
    const h = (await box(page, 1)).height;
    await drag(page, [e.x + 300, e.y + 4], [e.x + 300, e.y + 120]);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect((await box(page, 1)).height).toBeCloseTo(h, 0);
  });

  test('a chart is dragged next to another one or swapped with it', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('layout-button').click();
    await page.getByTestId('layout-2v').click();
    await page.keyboard.press('Escape');
    const grip = async (n: number): Promise<[number, number]> => {
      await cell(page, n).hover({ position: { x: 60, y: 90 } });
      const g = (await page.getByTestId(`chart-move-${n}`).boundingBox())!;
      return [g.x + g.width / 2, g.y + g.height / 2];
    };
    let t = await box(page, 2);
    await drag(page, await grip(1), [t.x + t.width / 2, t.y + t.height / 2]);
    await expect(page.getByTestId('layout-drop')).toHaveAttribute('data-zone', 'center');
    await page.mouse.up();
    expect((await box(page, 1)).x).toBeGreaterThan((await box(page, 2)).x);
    t = await box(page, 2);
    await drag(page, await grip(1), [t.x + t.width / 2, t.y + t.height - 20]);
    await expect(page.getByTestId('layout-drop')).toHaveAttribute('data-zone', 'bottom');
    await page.mouse.up();
    expect((await box(page, 1)).y).toBeGreaterThan((await box(page, 2)).y + 50);
    expect((await box(page, 1)).x).toBeCloseTo((await box(page, 2)).x, 0);
  });

  test('charts move with the arrow keys, and a right click on the grip does nothing', async ({
    page,
  }) => {
    await openApp(page);
    await tool(page, 1, 'split-right');
    await cell(page, 1).hover({ position: { x: 60, y: 90 } });
    await page.getByTestId('chart-move-1').click({ button: 'right' });
    await expect(page.locator('.layout-grid.dragging')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByTestId('chart-move-1').focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await box(page, 1)).x > (await box(page, 2)).x).toBe(true);
    await expect(page.getByTestId('chart-move-1')).toBeFocused();
  });

  test('two charts of one market share their drawings', async ({ page }) => {
    await openApp(page);
    await tool(page, 1, 'split-right');
    for (const n of [1, 2]) {
      await chooseTool(page, 'hline');
      const b = await box(page, n);
      await page.mouse.click(b.x + b.width / 3, b.y + b.height * (0.2 + n * 0.1));
      await expect.poll(async () => (await drawings(page)).length).toBe(n);
      await page.keyboard.press('Escape');
    }
    await page.reload();
    await expect(cells(page)).toHaveCount(2);
    expect(await drawings(page)).toHaveLength(2);
  });

  test('the menu adds up to eight charts and saves the arrangement', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('layout-button').click();
    for (const side of ['right', 'below', 'right'])
      await page.getByTestId(`layout-add-${side}`).click();
    await expect(cells(page)).toHaveCount(4);
    await page.getByTestId('layout-name').fill('Mine');
    await page.getByTestId('layout-save').click();
    await page.getByTestId('layout-1').click();
    await expect(cells(page)).toHaveCount(1);
    await page.getByRole('button', { name: /^Mine/ }).click();
    await expect(cells(page)).toHaveCount(4);
    for (const n of [1, 1, 2, 2]) {
      const b = await box(page, n);
      await tool(page, n, b.width > 330 ? 'split-right' : 'split-down');
    }
    await expect(cells(page)).toHaveCount(8);
    await expect(page.locator('[data-testid^="chart-split-"]')).toHaveCount(0);
    await page.getByTestId('layout-button').click();
    await expect(page.getByTestId('layout-add-right')).toBeDisabled();
  });

  test('with a synced time range charts follow the one that is moved, and a new one joins', async ({
    page,
  }) => {
    test.slow(); // the longest test here: over a minute on a busy machine
    await openApp(page);
    await tool(page, 1, 'split-right');
    await page.getByTestId('layout-button').click();
    await page.getByTestId('layout-sync-time').check();
    await page.keyboard.press('Escape');
    /** First and last visible bar, from the export of the focused chart. */
    const range = async (n: number) => {
      await cell(page, n).click({ position: { x: 60, y: 90 } });
      const download = page.waitForEvent('download');
      await page.getByTestId('export-csv').click();
      const lines = (await readFile((await (await download).path())!, 'utf8')).trim().split('\n');
      return [lines[1], lines.at(-1)].map((l) => Date.parse(l!.split(',')[0]!));
    };
    const same = async (want: number[], charts: number[]) => {
      for (const n of charts) {
        const got = await range(n);
        // Charts of another width can round to the next bar.
        got.forEach((t, i) => expect(Math.abs(t - want[i]!), `chart ${n}`).toBeLessThan(2 * 3.6e6));
      }
    };
    const pan = async (n: number, dx: number) => {
      const b = await box(page, n);
      await drag(page, [b.x + 80, b.y + 100], [b.x + 80 + dx, b.y + 100]);
      await page.mouse.up();
      await page.waitForTimeout(500); // let it glide out
    };
    const before = await range(1);
    await pan(1, 180);
    const moved = await range(1);
    expect(moved[0]).toBeLessThan(before[0]! - 10 * 3.6e6);
    await same(moved, [1, 2]);

    // The pointer leaves the new chart at once, before it has data.
    await tool(page, 2, 'split-down');
    const one = await box(page, 1);
    await page.mouse.move(one.x + 100, one.y + 80);
    await same(moved, [1, 2, 3]);

    // Again in the slot of a closed chart, and with another market.
    await tool(page, 3, 'close');
    await tool(page, 1, 'split-down');
    await same(moved, [1, 2, 3]);
    await page.locator('[data-testid^="watch-row-"][data-testid$="ETHUSDT"]').click();
    await expect(cell(page, 3)).toHaveAttribute('data-symbol', /ETHUSDT/);
    await same(moved, [1, 2, 3]);

    // Keys move the focused chart, wherever the pointer is.
    await cell(page, 1).click({ position: { x: 60, y: 90 } });
    await cell(page, 2).hover({ position: { x: 60, y: 90 } });
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
    const keyed = await range(1);
    expect(keyed[0]).toBeLessThan(moved[0]!);
    await same(keyed, [1, 2, 3]);
    await page.reload();
    await expect(cells(page)).toHaveCount(3);
    await same(await range(1), [2, 3]);
  });
});
