import { expect, test } from '@playwright/test';
import { openApp } from './lib/app';

test('data that cannot be read is reported and a copy is kept', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('done')) localStorage.setItem('openwick.scripts.v1', '{"mine":[{');
    sessionStorage.setItem('done', '1');
  });
  await openApp(page);
  await expect(page.getByTestId('storage-broken')).toContainText('scripts');
  const copy = await page.evaluate(() =>
    localStorage.getItem('openwick.broken.openwick.scripts.v1'),
  );
  expect(copy).toBe('{"mine":[{');
  await page.reload();
  await expect(page.locator('.legend').first()).toBeVisible();
  await expect(page.getByTestId('storage-broken')).toHaveCount(0);
});

test('full storage is reported, and changes are saved once there is room', async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage))
      if (k.startsWith('openwick.symbols.')) localStorage.removeItem(k);
    for (let size = 1 << 20; size >= 1; size >>= 1)
      for (let i = 0; ; i++)
        try {
          localStorage.setItem(`fill.${size}.${i}`, 'x'.repeat(size));
        } catch {
          break;
        }
  });
  await page.keyboard.press('/');
  await page.getByTestId('library-tab-all').click();
  await page.getByTestId('library-search').fill('EMA Cross');
  await page.locator('[data-testid^="library-item-"]').first().click();
  await page.getByTestId('library-add').click();
  const notice = page.getByTestId('storage-full');
  await expect(notice).toContainText('not saved');
  const saved = () =>
    page.evaluate(() =>
      (localStorage.getItem('openwick.workspace.v1') ?? '').includes('EMA Cross'),
    );
  expect(await saved()).toBe(false);
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage))
      if (k.startsWith('fill.')) localStorage.removeItem(k);
  });
  // The next change that is saved also saves what was waiting.
  await page.keyboard.press('Escape');
  await page.getByTestId('bottom-tab-editor').click();
  await expect(notice).toHaveCount(0);
  expect(await saved()).toBe(true);
});
