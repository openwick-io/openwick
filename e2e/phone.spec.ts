import { readFileSync } from 'node:fs';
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

type Pt = { time: number; price: number };

/** The drawings of the open symbol, as saved by the app. */
async function savedDrawings(page: Page): Promise<{ points: Pt[] }[]> {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('openwick.drawings.'));
    return key ? JSON.parse(localStorage.getItem(key) ?? '[]') : [];
  });
}

/** A one-finger drag with real touch events (Playwright's touchscreen only taps). */
async function fingerDrag(page: Page, from: [number, number], to: [number, number], steps = 8) {
  const cdp = await page.context().newCDPSession(page);
  const at = (x: number, y: number) => [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(...from) });
  for (let i = 1; i <= steps; i++) {
    const x = from[0] + ((to[0] - from[0]) * i) / steps;
    const y = from[1] + ((to[1] - from[1]) * i) / steps;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(x, y) });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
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
    await expect(page.getByTestId('drawing-settings')).toBeVisible();
  });

  test('a drawing is edited like on TradingView: tap to select, then drag a point by its offset', async ({
    page,
  }) => {
    await openPhone(page);
    await page.getByTestId('ph-draw').tap();
    await page.getByTestId('ph-tool-trend').tap();
    const box = await chartBox(page);
    const A: [number, number] = [box.x + box.width * 0.2, box.y + box.height * 0.5];
    const B: [number, number] = [box.x + box.width * 0.6, box.y + box.height * 0.3];
    await page.touchscreen.tap(...A);
    await page.waitForTimeout(100);
    await page.touchscreen.tap(...B);
    await expect(page.getByTestId('drawing-settings')).toBeVisible();
    const placed = (await savedDrawings(page))[0]!.points;
    const mid: [number, number] = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
    // leave the drawing tool (it stays on for several drawings)
    await page.locator('[data-testid="ph-tool-pill"] button').last().tap();
    await expect(page.getByTestId('ph-tool-pill')).toHaveCount(0);

    // a tap on empty chart clears the selection
    await page.touchscreen.tap(box.x + box.width * 0.35, box.y + box.height * 0.3);
    await expect(page.getByTestId('drawing-settings')).toHaveCount(0);

    // an unselected drawing does not move: the finger scrolls the chart instead
    await fingerDrag(page, mid, [mid[0], mid[1] + 60]);
    await page.waitForTimeout(300);
    expect((await savedDrawings(page))[0]!.points).toEqual(placed);
    await expect(page.getByTestId('drawing-settings')).toHaveCount(0);

    // a tap on the line selects it (generous touch target: 10 px off the line)
    await page.touchscreen.tap(mid[0], mid[1] + 10);
    await expect(page.getByTestId('drawing-settings')).toBeVisible();

    // grab the end point 16 px to its right and drag straight up: the point keeps its time (it does not jump
    // under the finger) and moves up in price
    await fingerDrag(page, [B[0] + 16, B[1]], [B[0] + 16, B[1] - 60]);
    await page.waitForTimeout(300);
    const moved = (await savedDrawings(page))[0]!.points;
    expect(moved[0]).toEqual(placed[0]);
    expect(moved[1]!.time).toBe(placed[1]!.time);
    expect(moved[1]!.price).toBeGreaterThan(placed[1]!.price);
  });

  test('with the drawing tool still on, touching a point of a drawing edits it instead of starting a new one', async ({
    page,
  }) => {
    await openPhone(page);
    await page.getByTestId('ph-draw').tap();
    await page.getByTestId('ph-tool-trend').tap();
    const box = await chartBox(page);
    const A: [number, number] = [box.x + box.width * 0.2, box.y + box.height * 0.5];
    const B: [number, number] = [box.x + box.width * 0.6, box.y + box.height * 0.3];
    await page.touchscreen.tap(...A);
    await page.waitForTimeout(100);
    await page.touchscreen.tap(...B);
    await expect(page.getByTestId('ph-tool-pill')).toBeVisible();
    const placed = (await savedDrawings(page))[0]!.points;

    // drag the start point up (finger 12 px beside it): still one drawing, its start moved up in price
    await fingerDrag(page, [A[0] + 12, A[1]], [A[0] + 12, A[1] - 50]);
    await page.waitForTimeout(300);
    const after = await savedDrawings(page);
    expect(after).toHaveLength(1);
    expect(after[0]!.points[0]!.time).toBe(placed[0]!.time);
    expect(after[0]!.points[0]!.price).toBeGreaterThan(placed[0]!.price);
    expect(after[0]!.points[1]).toEqual(placed[1]);

    // a tap on empty chart still starts the next drawing
    await page.touchscreen.tap(box.x + box.width * 0.35, box.y + box.height * 0.25);
    await page.waitForTimeout(100);
    await page.touchscreen.tap(box.x + box.width * 0.5, box.y + box.height * 0.2);
    await page.waitForTimeout(300);
    expect(await savedDrawings(page)).toHaveLength(2);
  });

  test('the selected drawing gets a compact toolbar that fits the screen, the rest is in a sheet', async ({
    page,
  }) => {
    await openPhone(page);
    await page.getByTestId('ph-draw').tap();
    await page.getByTestId('ph-tool-trend').tap();
    const box = await chartBox(page);
    await page.touchscreen.tap(box.x + box.width * 0.2, box.y + box.height * 0.5);
    await page.waitForTimeout(100);
    await page.touchscreen.tap(box.x + box.width * 0.6, box.y + box.height * 0.3);
    const bar = page.getByTestId('drawing-settings');
    await expect(bar).toBeVisible();
    const b = (await bar.boundingBox())!;
    const vw = page.viewportSize()!.width;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(vw);

    await page.getByTestId('drawing-width').tap();
    await expect
      .poll(async () => (await savedDrawings(page))[0] as { width?: number })
      .toMatchObject({ width: 2 });

    await page.getByTestId('drawing-sheet').tap();
    const sheet = page.getByTestId('ph-sheet-drawing');
    await expect(sheet).toBeVisible();
    await sheet.getByTestId('drawing-extend-right').tap();
    await expect
      .poll(async () => (await savedDrawings(page))[0] as { extendRight?: boolean })
      .toMatchObject({ extendRight: true });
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
    // The exit question is for the Android app only: a browser's back button never shows it.
    await expect(page.getByTestId('exit-confirm')).toHaveCount(0);
    // The settings are in the same menu: every section is one tap away, and back returns to it.
    for (const s of ['Appearance', 'Search', 'Alerts', 'AI agents', 'Advanced']) {
      await page.getByTestId(`ph-menu-settings-${s}`).tap();
      await expect(
        page.getByRole('dialog').getByRole('heading', { name: s, level: 2 }),
      ).toBeVisible();
      await expect(page.locator('.settings-nav')).toHaveCount(0);
      await page.getByRole('dialog').getByRole('button', { name: 'Back' }).tap();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.getByTestId('ph-page-menu')).toBeVisible();
    }
    await page.getByTestId('ph-menu-settings-About').tap();
    // Settings shows the installed version, so people can tell which build they run.
    const { version } = JSON.parse(readFileSync('apps/app/package.json', 'utf8')) as {
      version: string;
    };
    await expect(page.getByTestId('app-version')).toHaveText(`Version ${version}`);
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

  test('the chart never shows up between two tabs', async ({ page }) => {
    await openPhone(page);
    await page.getByTestId('ph-tab-market').tap(); // loaded once
    await page.locator('.lib-layout').waitFor();
    await page.getByTestId('library-dialog').getByRole('button', { name: 'Close' }).first().tap();
    await page.getByTestId('ph-tab-watchlist').tap();
    await expect(page.getByTestId('ph-page-watchlist')).toBeVisible();
    // Every frame: is the middle of the screen covered by something that is not see-through?
    await page.evaluate(() => {
      const w = window as unknown as { seen: string[]; frames: number };
      w.seen = [];
      w.frames = 0;
      const look = () => {
        w.frames++;
        const top = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
        const cover = top?.closest('.ph-page, .modal:has(.lib-layout)');
        if (!cover) w.seen.push(top?.className.toString() ?? 'nothing');
        else {
          const s = getComputedStyle(cover);
          const box = cover.getBoundingClientRect();
          if (s.opacity !== '1' || box.top > 60) w.seen.push(`${s.opacity} ${box.top}`);
        }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    for (const tab of ['alerts', 'menu', 'watchlist', 'market']) {
      await page.getByTestId(`ph-tab-${tab}`).tap();
      await page.waitForTimeout(300);
    }
    await page.getByTestId('library-dialog').getByRole('button', { name: 'Close' }).first().tap();
    await page.waitForTimeout(200);
    const r = await page.evaluate(() => {
      const { seen, frames } = window as unknown as { seen: string[]; frames: number };
      return { seen, frames };
    });
    expect(r.frames).toBeGreaterThan(20);
    expect(r.seen).toEqual([]);
    await expect(page.getByTestId('ph-page-watchlist')).toBeVisible(); // where it was opened
  });

  test('what is added in the Marketplace is shown on the chart', async ({ page }) => {
    await openPhone(page);
    await page.getByTestId('ph-tab-alerts').tap();
    await page.getByTestId('ph-tab-market').tap();
    const dialog = page.getByTestId('library-dialog');
    await dialog
      .getByRole('button', { name: /built-in/i })
      .first()
      .tap();
    await dialog.locator('.lib-list li button').first().tap();
    await dialog.getByRole('button', { name: /^add/i }).first().tap();
    if (await dialog.count()) await dialog.getByRole('button', { name: 'Close' }).first().tap();
    await expect(page.getByTestId('ph-page-alerts')).toHaveCount(0);
  });

  test('watchlist folders: a long press opens the menu, and does not open the chart', async ({
    page,
  }) => {
    await openPhone(page);
    await page.getByTestId('ph-tab-watchlist').tap();
    const hold = async (id: string) => {
      const b = (await page.getByTestId(id).boundingBox())!;
      const cdp = await page.context().newCDPSession(page);
      const touchPoints = [{ x: b.x + 60, y: b.y + b.height / 2, id: 1 }];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints });
      await page.waitForTimeout(700);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
      await expect(page.getByTestId('watch-menu')).toBeVisible();
    };
    await hold('watch-row-binance:ETHUSDT');
    await page.getByTestId('watch-menu').getByRole('button', { name: 'New folder' }).tap();
    await page.getByLabel('Folder name').fill('Majors');
    await page.keyboard.press('Enter');
    const folder = page.getByTestId('watch-folder-Majors');
    await expect(folder).toContainText('1');
    await hold('watch-row-binance:SOLUSDT');
    await page.getByTestId('watch-menu').getByRole('button', { name: 'Majors' }).tap();
    await expect(folder).toContainText('2');
    await expect(page.getByTestId('ph-page-watchlist')).toBeVisible();
    await folder.tap();
    await expect(page.getByTestId('watch-row-binance:ETHUSDT')).toHaveCount(0);
    await page.getByRole('button', { name: 'Options for Majors' }).tap();
    await page.getByTestId('watch-menu').getByRole('button', { name: 'Delete folder' }).tap();
    await expect(page.getByTestId('watch-row-binance:ETHUSDT')).toBeVisible();
    await page.getByTestId('watch-row-binance:ETHUSDT').tap(); // a tap still opens the chart
    await expect(page.getByTestId('ph-page-watchlist')).toHaveCount(0);
  });

  test('the back button closes a dialog, like a sheet', async ({ page }) => {
    await openPhone(page);
    // From the chart: the create-alert dialog closes, the chart stays.
    await page.getByRole('button', { name: 'Create alert' }).first().tap();
    await expect(page.getByTestId('alert-dialog')).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId('alert-dialog')).toHaveCount(0);
    await expect(page.getByTestId('ph-page-alerts')).toHaveCount(0);
    // From the alerts page: back closes the dialog first, then the page.
    await page.getByTestId('ph-tab-alerts').tap();
    await expect(page.getByTestId('ph-page-alerts')).toBeVisible();
    await page.getByRole('button', { name: 'Create alert' }).first().tap();
    await expect(page.getByTestId('alert-dialog')).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId('alert-dialog')).toHaveCount(0);
    await expect(page.getByTestId('ph-page-alerts')).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId('ph-page-alerts')).toHaveCount(0);
    // Closed with its own button, the dialog leaves no extra history behind: back still closes the next layer.
    await page.getByTestId('ph-tab-menu').tap();
    await page.getByRole('button', { name: 'Create alert' }).first().tap();
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).tap();
    await expect(page.getByTestId('alert-dialog')).toHaveCount(0);
    await page.goBack();
    await expect(page.getByTestId('ph-page-menu')).toHaveCount(0);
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

  test('a chart is added and closed from the menu', async ({ page }) => {
    await openPhone(page);
    await page.getByTestId('ph-tab-menu').tap();
    await page.getByTestId('layout-button').tap();
    await page.getByTestId('layout-add-below').tap();
    await page.getByTestId('ph-tab-chart').tap();
    await expect(page.locator('[data-testid^="cell-"]')).toHaveCount(2);
    await page.getByTestId('chart-close-2').tap();
    await expect(page.locator('[data-testid^="cell-"]')).toHaveCount(1);
    await page.getByTestId('toast-chart-closed').tap();
    await expect(page.locator('[data-testid^="cell-"]')).toHaveCount(2);
  });

  test('trade on paper from the menu', async ({ page }) => {
    await openPhone(page);
    await page.getByTestId('ph-tab-menu').tap();
    await page.getByTestId('ph-menu-trade').tap();
    await page.getByTestId('paper-start-ticket').tap();
    await page.getByTestId('ticket-pct-25').tap();
    await page.getByTestId('ticket-long').tap();
    await expect(page.getByTestId('position-binance:BTCUSDT')).toBeVisible();
  });
});
