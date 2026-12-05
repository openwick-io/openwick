import { expect, test, type Page } from '@playwright/test';
import { DRAWING_TYPES } from '../packages/chart/src/types';
import { toolDef, toolGroups } from '../packages/chart/src/drawings';

const GROUP_OF = new Map(toolGroups().flatMap((g) => g.tools.map((t) => [t.type, g.id] as const)));

async function canvasBox(page: Page) {
  const box = await page.locator('canvas').first().boundingBox();
  if (!box) throw new Error('no chart canvas');
  return box;
}

/** Zig-zag points inside the plot area so every pattern tool gets sensible anchors. */
function pts(box: { x: number; y: number; width: number; height: number }, n: number) {
  return Array.from({ length: n }, (_, i) => ({
    x: box.x + box.width * (0.18 + (i * 0.5) / Math.max(1, n - 1)),
    y: box.y + box.height * (i % 2 ? 0.2 : 0.5) + (i % 3) * 8,
  }));
}

test.beforeEach(async ({ page }) => {
  await page.goto('/?demo=1&symbol=BTCUSDT&tf=1h');
  await expect(page.getByTestId('drawbar')).toBeVisible();
  await page.waitForTimeout(600);
});

for (const type of DRAWING_TYPES) {
  test(`draw ${type}`, async ({ page }) => {
    const def = toolDef(type);
    const box = await canvasBox(page);
    const group = GROUP_OF.get(type)!;
    await page.getByTestId(`draw-group-${group}`).click();
    await page.getByTestId(`draw-tool-${type}`).click();

    if (def.anchors === 'free') {
      const p = pts(box, 8);
      await page.mouse.move(p[0]!.x, p[0]!.y);
      await page.mouse.down();
      for (const q of p.slice(1)) await page.mouse.move(q.x, q.y, { steps: 4 });
      await page.mouse.up();
    } else {
      const n = def.anchors === 'poly' ? 4 : (def.place ?? def.anchors);
      const p = pts(box, n);
      for (const q of p) {
        await page.mouse.move(q.x, q.y, { steps: 3 });
        await page.mouse.down();
        await page.mouse.up();
      }
      if (def.anchors === 'poly') await page.keyboard.press('Enter');
    }

    if (def.needsText) {
      await page.getByRole('textbox').first().fill('hello');
      await page.keyboard.press('Enter');
    }
    // the measure tool is transient: it is never selected, so it has no settings bar
    if (type !== 'measure') await expect(page.getByTestId('drawing-settings')).toBeVisible();
    await page.screenshot({ path: `test-results/drawings/${type}.png`, clip: box });
  });
}
