import { expect, type Page } from '@playwright/test';
import { toolGroups } from '../../packages/chart/src/drawings';

/** Shared helpers for e2e specs and for the trader agents (see docs/agents/). Stable ids only: data-testid / ARIA. */

const GROUP_OF = new Map(toolGroups().flatMap((g) => g.tools.map((t) => [t.type, g.id] as const)));

export async function openApp(
  page: Page,
  q: { symbol?: string; tf?: string; demo?: boolean } = {},
): Promise<void> {
  const p = new URLSearchParams();
  if (q.demo ?? true) p.set('demo', '1'); // synthetic data: deterministic, offline
  p.set('symbol', q.symbol ?? 'BTCUSDT');
  p.set('tf', q.tf ?? '1h');
  await page.goto(`/?${p}`);
  await expect(page.getByTestId('drawbar')).toBeVisible();
  await page.waitForTimeout(500);
}

export async function chartBox(page: Page) {
  const box = await page.locator('canvas').first().boundingBox();
  if (!box) throw new Error('chart canvas not found');
  return box;
}

/** Pick a timeframe from the toolbar: pinned button if present, else through the dropdown. */
export async function selectTimeframe(page: Page, tf: string): Promise<void> {
  const pinned = page.getByTestId(`tf-${tf}`);
  if (await pinned.count()) {
    await pinned.click();
    return;
  }
  await page.getByTestId('tf-menu-button').click();
  await page.getByTestId(`tf-menu-item-${tf}`).click();
}

/** Choose a drawing tool by its type id (e.g. 'fib', 'xabcd', 'long'). */
export async function chooseTool(page: Page, type: string): Promise<void> {
  await page.getByTestId(`draw-group-${GROUP_OF.get(type as never)}`).click();
  await page.getByTestId(`draw-tool-${type}`).click();
}

/** Click a sequence of points given as fractions (0..1) of the chart canvas. */
export async function clickPoints(page: Page, pts: [number, number][]): Promise<void> {
  const box = await chartBox(page);
  for (const [fx, fy] of pts) {
    await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy, { steps: 3 });
    await page.mouse.down();
    await page.mouse.up();
  }
}
