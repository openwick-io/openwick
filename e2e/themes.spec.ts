import { expect, test, type Page } from '@playwright/test';
import { openApp } from './lib/app';

/** What the document currently shows: the theme attributes and two resolved colours. */
const look = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement;
    const css = getComputedStyle(root);
    return {
      base: root.dataset.theme,
      id: root.dataset.themeId,
      bg: css.getPropertyValue('--bg').trim(),
      keyword: css.getPropertyValue('--syn-keyword').trim(),
      scheme: css.colorScheme,
    };
  });

test.describe('themes', () => {
  test('the built-in themes apply from the settings dialog and persist', async ({ page }) => {
    await openApp(page);
    expect(await look(page)).toEqual({
      base: 'dark',
      id: 'dark',
      bg: '#0b0c0e',
      keyword: '#c792ea',
      scheme: 'dark',
    });

    await page.getByRole('button', { name: 'Settings' }).click();
    const light = page.getByRole('button', { name: 'Light', exact: true });
    await light.click();
    await expect(light).toHaveClass(/active/);
    const expected = {
      base: 'light',
      id: 'light',
      bg: '#f4f2ee',
      keyword: '#7b30b8',
      scheme: 'light',
    };
    expect(await look(page)).toEqual(expected);

    await page.waitForTimeout(600); // the workspace is saved on a short debounce
    await page.reload();
    await expect(page.getByTestId('drawbar')).toBeVisible();
    expect(await look(page)).toEqual(expected);
  });
});
