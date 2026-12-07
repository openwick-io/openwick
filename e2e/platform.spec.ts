import { expect, test, type Page } from '@playwright/test';

/**
 * The app against the REAL Openwick platform (the Cloudflare Worker, run locally with `wrangler dev`, DEV_MODE=1 so the
 * email code can be read from the login page). Skipped unless PLATFORM_URL is set:
 *   PLATFORM_URL=http://localhost:8788 pnpm e2e e2e/platform.spec.ts
 * Covers: sign in with an email code from the app, account shown, publish a free script from My scripts, the script is
 * public, unpublish, sign out revokes the session.
 */
const PLATFORM = process.env.PLATFORM_URL ?? '';
test.skip(!PLATFORM, 'set PLATFORM_URL to a running platform (wrangler dev)');
test.describe.configure({ mode: 'default' });

const EMAIL = `e2e-${Date.now()}@example.com`;

async function signInByEmail(page: Page) {
  await page.goto(`/?demo=1&symbol=BTCUSDT&tf=1h&platform=${encodeURIComponent(PLATFORM)}`);
  await page.getByTestId('auth-connect').click();
  await page.getByTestId('auth-connect-openwick').click(); // any provider button opens the platform's sign-in page
  await page.waitForURL(`${PLATFORM}/login?**`);
  await page.getByTestId('login-email').fill(EMAIL);
  await page.getByTestId('login-send').click();
  await expect(page.getByTestId('login-code')).toBeVisible();
  const code = await page.evaluate(() => (window as unknown as { __dev?: string }).__dev);
  expect(code).toMatch(/^\d{6}$/);
  await page.getByTestId('login-code').fill(code!);
  await page.getByTestId('login-verify').click();
  await expect(page.getByTestId('auth-user-menu')).toBeVisible();
}

test('sign in with an email code, publish a free script, see it public, unpublish, sign out', async ({
  page,
  request,
}) => {
  const title = `E2E RSI ${Date.now()}`;
  await page.addInitScript(
    ([t]) => {
      if (localStorage.getItem('seeded')) return;
      localStorage.setItem('seeded', '1');
      localStorage.setItem(
        'openwick.scripts.v1',
        JSON.stringify({
          installed: {},
          mine: [
            {
              id: 'my_e2e',
              name: t,
              kind: 'indicator',
              source: '# kind: indicator\nplot("rsi", rsi(close, 14))\n',
              updatedAt: 1,
            },
          ],
        }),
      );
    },
    [title],
  );
  await signInByEmail(page);
  await expect(page).not.toHaveURL(/code=|state=/);
  await expect(page.getByTestId('auth-user-menu')).toContainText(EMAIL.split('@')[0]!.slice(0, 6));

  // The marketplace connection is live: the account answers on the platform.
  await page.keyboard.press('/');
  await expect(page.getByTestId('library-dialog')).toBeVisible();
  await page.getByTestId('library-tab-mine').click();
  await page.getByTestId('library-search').fill(title);
  await page.locator('[data-testid^="library-item-"]').first().click();
  await page.getByTestId('lib-publish').click();
  await expect(page.getByTestId('lib-unpublish')).toBeVisible();

  const list = (await (
    await request.get(`${PLATFORM}/api/v1/listings?q=${encodeURIComponent(title)}`)
  ).json()) as { items: { title: string; slug: string }[] };
  expect(list.items.map((i) => i.title)).toEqual([title]);
  const pub = (await (
    await request.get(`${PLATFORM}/api/v1/listings/${list.items[0]!.slug}`)
  ).json()) as { source: string };
  expect(pub.source).toContain('rsi(close, 14)');

  await page.getByTestId('lib-unpublish').click();
  await expect(page.getByTestId('lib-publish')).toBeVisible();
  const after = (await (
    await request.get(`${PLATFORM}/api/v1/listings?q=${encodeURIComponent(title)}`)
  ).json()) as { items: unknown[] };
  expect(after.items).toEqual([]);

  await page.keyboard.press('Escape');
  await page.getByTestId('auth-user-menu').click();
  await page.getByTestId('auth-signout').click();
  await expect(page.getByTestId('auth-connect')).toBeVisible();
});

test('"keep me signed in" survives a reload on the real platform (refresh token rotation)', async ({
  page,
}) => {
  await page.goto(`/?demo=1&symbol=BTCUSDT&tf=1h&platform=${encodeURIComponent(PLATFORM)}`);
  await page.getByTestId('auth-connect').click();
  await page.getByTestId('auth-remember').check();
  await page.getByTestId('auth-connect-openwick').click();
  await page.waitForURL(`${PLATFORM}/login?**`);
  await page.getByTestId('login-email').fill(`keep-${Date.now()}@example.com`);
  await page.getByTestId('login-send').click();
  await expect(page.getByTestId('login-code')).toBeVisible();
  const code = await page.evaluate(() => (window as unknown as { __dev?: string }).__dev);
  await page.getByTestId('login-code').fill(code!);
  await page.getByTestId('login-verify').click();
  await expect(page.getByTestId('auth-user-menu')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('auth-user-menu')).toBeVisible();
});
