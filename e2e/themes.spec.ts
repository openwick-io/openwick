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

test.describe('theme catalogue', () => {
  // the CDN is blocked, so the tests use the themes bundled into the app
  test.beforeEach(async ({ page }) => {
    await page.route(/cdn\.jsdelivr\.net\/gh\/openwick-io\/openwick-themes/, (r) => r.abort());
    await openApp(page);
    await page.getByRole('button', { name: 'Settings' }).click();
  });

  test('a theme from the catalogue downloads, applies, stays in place and persists', async ({
    page,
  }) => {
    await expect(page.getByTestId('theme-dark')).toHaveAttribute('aria-pressed', 'true');
    const order = () =>
      page
        .locator('[data-testid^="theme-"][aria-pressed]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
    const before = await order();
    await page.getByTestId('theme-nord').click();
    await expect(page.getByTestId('theme-nord')).toHaveAttribute('aria-pressed', 'true');
    expect(await order()).toEqual(before); // choosing a theme does not move its card
    expect(await look(page)).toMatchObject({ base: 'dark', id: 'nord', bg: '#2e3440' });

    await page.waitForTimeout(600);
    await page.reload();
    await expect(page.getByTestId('drawbar')).toBeVisible();
    expect(await look(page)).toMatchObject({ id: 'nord', bg: '#2e3440', keyword: '#81a1c1' });
  });

  test('themes can be searched and filtered by base; variants share a card', async ({ page }) => {
    await page.getByRole('button', { name: 'Light themes' }).click();
    await expect(page.getByTestId('theme-nord')).toHaveCount(0);
    await expect(page.getByTestId('theme-gruvbox-light')).toBeVisible();
    await page.getByRole('button', { name: 'All themes' }).click();
    await page.getByRole('textbox', { name: 'Search themes' }).fill('mocha');
    await expect(page.getByTestId('theme-nord')).toHaveCount(0);
    await page
      .getByRole('group', { name: 'Catppuccin' })
      .getByRole('button', { name: 'Catppuccin Mocha' })
      .click();
    expect(await look(page)).toMatchObject({ id: 'catppuccin-mocha' });
  });

  test('a light theme switches the base', async ({ page }) => {
    await page.getByTestId('theme-catppuccin-latte').click();
    expect(await look(page)).toMatchObject({
      base: 'light',
      id: 'catppuccin-latte',
      scheme: 'light',
    });
  });

  test('a theme file can be imported; a broken one is refused with a reason', async ({ page }) => {
    const theme = `[meta]
id = "mine"
name = "Mine"
base = "dark"
[ui]
bg = "#101820"
surface = "#182430"
text = "#e8f0f8"
accent = "#ffcc00"
up = "#33dd88"
down = "#ff5566"
`;
    const pick = (name: string, body: string) =>
      page
        .getByTestId('theme-file')
        .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(body) });

    await pick('mine.toml', theme);
    await expect(page.getByTestId('theme-mine')).toHaveAttribute('aria-pressed', 'true');
    expect(await look(page)).toMatchObject({ id: 'mine', bg: '#101820' });

    await pick(
      'broken.toml',
      theme.replace('"#ffcc00"', '"url(https://example.com)"').replace('"mine"', '"other"'),
    );
    await expect(page.getByRole('alert')).toContainText('broken.toml is not a usable theme');
    await expect(page.getByRole('alert')).toContainText('ui.accent is not a colour');
    await expect(page.getByTestId('theme-other')).toHaveCount(0);
    expect(await look(page)).toMatchObject({ id: 'mine' });

    await page.getByRole('button', { name: 'Remove Mine' }).click();
    await expect(page.getByTestId('theme-mine')).toHaveCount(0);
    expect(await look(page)).toMatchObject({ id: 'dark', bg: '#0b0c0e' });
  });
});
