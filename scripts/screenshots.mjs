// Regenerates the README screenshots in docs/img (real Binance candles and the live openwick.io listings).
//   pnpm dev            # in another terminal
//   node scripts/screenshots.mjs [http://localhost:5173]
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const base = process.argv[2] ?? 'http://localhost:5173';
const out = resolve(dirname(fileURLToPath(import.meta.url)), '../docs/img');
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
const shot = (name) => page.screenshot({ path: `${out}/${name}.png` });

async function addFromLibrary(query) {
  await page.keyboard.press('/');
  await page.getByTestId('library-tab-builtin').click();
  await page.getByTestId('library-search').fill(query);
  await page.locator('[data-testid^="library-item-"]').first().click();
  await page.getByTestId('library-add').click();
  await page.keyboard.press('Escape').catch(() => {});
}

await page.goto(`${base}/?symbol=BTCUSDT&tf=4h`, { waitUntil: 'domcontentloaded' });
await page.getByTestId('drawbar').waitFor();
await page.waitForTimeout(2500);
await addFromLibrary('Bollinger');
await page.waitForTimeout(800);
await shot('chart');

// Marketplace: live listings of openwick.io
await page.getByTestId('marketplace-open').click();
await page.getByTestId('library-dialog').waitFor();
await page.waitForSelector('[data-testid^="library-item-ml:"]', { timeout: 20000 });
await page.locator('[data-testid^="library-item-ml:"]').first().click();
await page.waitForSelector('[data-testid="market-detail"]', { timeout: 20000 });
await page.waitForTimeout(800);
await shot('marketplace');
await page.keyboard.press('Escape');

// Studio
await page.getByTestId('studio-open').click();
await page.getByTestId('studio-view').waitFor();
await page.getByTestId('studio-run').click();
await page.waitForTimeout(2500);
await shot('studio');

await browser.close();
console.log(`screenshots in ${out}`);
