import { expect, test, type Page } from '@playwright/test';

/**
 * Sign-in flows against the mock platform (e2e/mock-platform, started by playwright.config.ts).
 * Web build: authorization code + PKCE redirect, device code, token refresh, tamper checks.
 * The desktop loopback flow is covered by unit tests with a mocked `invoke`.
 */
const PLATFORM = 'http://localhost:4390';
const CORS = { 'access-control-allow-origin': '*' };
const PICTURE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAABTklEQVR4nO2YsRHCMBAEDUNGBbQCFVACKQVQEhlDCe6AVqiAnMAJM5KF9HfyS/6/0Jb/b3WWRvbmdHsMPWurbQCVA2jLAbTlANpyAG05gLZ2leqO13148Xz/0BvxAaLWf29xMZgACevhMBYGbQ1kuhePnxMHQOaGwkAAQHzgDN1voygAPoVgBdsJsHYSpI7tBFqQA2jLAbQFAbBOlEgd2wkMjBDACuYTGLApxAPkJCDzQdkDaK9QqRvWDsb8qJ88/T1atvtXYlICo4//QpNqeI3Kt1FtVXmF3q/n3K3D8cLtxQRI+A7HsEg4ADnWo4/gGCiAwHr4OIIBLWLQPaWOHIDlHqwmBOC6R2pKAGq4F1cuBqjnXla/DKC2e0GXAoBl3Jf26v4slAuw5PQXdbSRwPLTn9/XQAJa05/Z3UACjWvtALoLIMfD2hNoX90DfAF0TnzywKzINwAAAABJRU5ErkJggg==',
  'base64',
);

// One mock platform with shared state: run this file's tests one after another in one worker.
test.describe.configure({ mode: 'default' });

test.beforeEach(async ({ request }) => {
  await request.post(`${PLATFORM}/__test/reset`);
});

async function openApp(page: Page) {
  // ?platform= is remembered, so it survives the redirect round trip
  await page.goto(`/?demo=1&symbol=BTCUSDT&tf=1h&platform=${encodeURIComponent(PLATFORM)}`);
  await expect(page.getByTestId('auth-connect')).toBeVisible();
}

async function signInWithGoogle(page: Page, opts: { remember?: boolean } = {}) {
  await page.getByTestId('auth-connect').click();
  await expect(page.getByTestId('auth-dialog')).toBeVisible();
  if (opts.remember) await page.getByTestId('auth-remember').check();
  await page.getByTestId('auth-connect-openwick').click();
  await page.waitForURL(`${PLATFORM}/oauth/authorize?**`);
  await page.getByTestId('idp-google').click();
  await expect(page.getByTestId('auth-user-menu')).toBeVisible();
}

test('sign in with Google, see the marketplace user, sign out', async ({ page, request }) => {
  await openApp(page);
  await signInWithGoogle(page);
  await expect(page).not.toHaveURL(/code=|state=/); // callback params scrubbed
  await expect(page.getByTestId('auth-user-menu')).toContainText('Test User');
  expect((await (await request.get(`${PLATFORM}/__test/state`)).json()).activeFamilies).toBe(1);

  await page.getByTestId('auth-user-menu').click();
  await expect(page.getByTestId('auth-manage')).toHaveAttribute('href', `${PLATFORM}/dashboard`);
  await page.getByTestId('auth-signout').click();
  await expect(page.getByTestId('auth-connect')).toBeVisible();
  await expect(page.getByTestId('auth-user-menu')).toHaveCount(0);
  // tokens were revoked server side
  await expect
    .poll(async () => (await (await request.get(`${PLATFORM}/__test/state`)).json()).activeFamilies)
    .toBe(0);
});

test('the profile picture: in the account button and the settings; initials without one', async ({
  page,
}) => {
  let picture = true;
  await page.route(`${PLATFORM}/api/v1/auth/me`, async (route) => {
    const res = await route.fetch();
    await route.fulfill({
      response: res,
      json: { ...(await res.json()), avatar_url: 'https://lh3.googleusercontent.com/a' },
    });
  });
  await page.route(`${PLATFORM}/api/v1/me/avatar`, (route) =>
    picture
      ? route.fulfill({ contentType: 'image/png', body: PICTURE, headers: CORS })
      : route.fulfill({ status: 404, json: {}, headers: CORS }),
  );
  const outside: string[] = [];
  page.on('request', (r) => r.url().includes('googleusercontent') && outside.push(r.url()));
  await openApp(page);
  await signInWithGoogle(page, { remember: true });
  const shown = page.getByTestId('auth-user-menu').locator('img.avatar');
  await expect(shown).toHaveAttribute('src', /^data:image\/png;base64,/);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByText('Account').click();
  await expect(page.getByRole('dialog').locator('img.avatar')).toBeVisible();
  picture = false;
  await page.reload();
  await expect(page.getByTestId('auth-user-menu').locator('span.avatar')).toHaveText('TU');
  await expect(shown).toHaveCount(0);
  expect(outside).toEqual([]);
});

test('sign in with GitHub works too and a reload signs out unless "keep me signed in"', async ({
  page,
}) => {
  await openApp(page);
  await page.getByTestId('auth-connect').click();
  await page.getByTestId('auth-connect-openwick').click();
  await page.getByTestId('idp-github').click();
  await expect(page.getByTestId('auth-user-menu')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('auth-connect')).toBeVisible(); // nothing persisted by default
});

test('keep me signed in: refresh token survives a reload', async ({ page }) => {
  await openApp(page);
  await signInWithGoogle(page, { remember: true });
  await page.reload();
  await expect(page.getByTestId('auth-user-menu')).toBeVisible();
});

test('cancelling at the identity provider shows a message and stays signed out', async ({
  page,
}) => {
  await openApp(page);
  await page.getByTestId('auth-connect').click();
  await page.getByTestId('auth-connect-openwick').click();
  await page.getByTestId('idp-deny').click();
  await expect(page.getByTestId('auth-error')).toContainText(/cancelled/i);
  await expect(page.getByTestId('auth-user-menu')).toHaveCount(0);
});

test('device flow: code is shown, approving on the platform signs the app in', async ({
  page,
  context,
}) => {
  await openApp(page);
  await page.getByTestId('auth-connect').click();
  await page.getByTestId('auth-device').click();
  const code = page.getByTestId('auth-device-code');
  await expect(code).toHaveText(/^[A-Z]{4}-[A-Z]{4}$/);
  const userCode = (await code.textContent())!.trim();

  const other = await context.newPage();
  await other.goto(`${PLATFORM}/device`);
  await other.getByTestId('device-code-input').fill(userCode);
  await other.getByTestId('device-approve').click();
  await expect(other.getByTestId('device-done')).toHaveText('Approved');

  await expect(page.getByTestId('auth-user-menu')).toBeVisible({ timeout: 15_000 });
});

test('API token path: a valid owk_ token signs in, an invalid one is rejected', async ({
  page,
  request,
}) => {
  await openApp(page);
  await page.getByTestId('auth-connect').click();
  await page.getByTestId('auth-token').click();
  await page.getByTestId('auth-token-input').fill('owk_definitelyNotValid123');
  await page.getByTestId('auth-token-submit').click();
  await expect(page.getByTestId('auth-error')).toContainText(/rejected/i);

  // mint a real token through the device flow API (no UI), then paste it
  const d = await (
    await request.post(`${PLATFORM}/oauth/device`, { form: { client_id: 'openwick-app' } })
  ).json();
  await request.post(`${PLATFORM}/__test/approve-device`, { form: { user_code: d.user_code } });
  await new Promise((r) => setTimeout(r, 1100));
  const t = await (
    await request.post(`${PLATFORM}/oauth/token`, {
      form: {
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code: d.device_code,
        client_id: 'openwick-app',
      },
    })
  ).json();
  await page.getByTestId('auth-token-input').fill(t.access_token);
  await page.getByTestId('auth-token-submit').click();
  await expect(page.getByTestId('auth-user-menu')).toBeVisible();
});

test('access token expiry: the app refreshes by itself and stays signed in', async ({
  page,
  request,
}) => {
  await request.post(`${PLATFORM}/__test/config`, { data: { accessTtlSec: 3 } });
  await openApp(page);
  await signInWithGoogle(page);
  // short-lived token: the proactive refresh rotates the refresh token without a reload
  await expect
    .poll(async () => (await (await request.get(`${PLATFORM}/__test/state`)).json()).refreshes, {
      timeout: 15_000,
    })
    .toBeGreaterThanOrEqual(1);
  await expect(page.getByTestId('auth-user-menu')).toBeVisible();
  // and no reuse was detected (rotation is applied exactly once per refresh)
  expect((await (await request.get(`${PLATFORM}/__test/state`)).json()).reuseDetected).toBe(0);
});

test('revoked session: refresh is rejected and the app falls back to signed out', async ({
  page,
  request,
}) => {
  await request.post(`${PLATFORM}/__test/config`, { data: { accessTtlSec: 3 } });
  await openApp(page);
  await signInWithGoogle(page);
  // the server forgets every session (as if revoked from the dashboard)
  await request.post(`${PLATFORM}/__test/reset`); // drops all tokens: next refresh is invalid_grant
  await expect(page.getByTestId('auth-connect')).toBeVisible({ timeout: 15_000 });
});

test('tampered state is rejected and nothing is signed in', async ({ page, request }) => {
  await openApp(page);
  await page.getByTestId('auth-connect').click();
  await page.getByTestId('auth-connect-openwick').click();
  await page.waitForURL(`${PLATFORM}/oauth/authorize?**`);
  // the platform redirects back to the app: swap the state on the way
  await page.route('**/oauth/idp*', async (route) => {
    const res = await route.fetch({ maxRedirects: 0 });
    const loc = new URL(res.headers()['location']!);
    loc.searchParams.set('state', 'attacker-chosen-state');
    await route.fulfill({ status: 302, headers: { location: loc.toString() } });
  });
  await page.getByTestId('idp-google').click();
  await expect(page.getByTestId('auth-error')).toContainText(/rejected/i);
  await expect(page.getByTestId('auth-user-menu')).toHaveCount(0);
  // the code was never exchanged
  expect((await (await request.get(`${PLATFORM}/__test/state`)).json()).tokenExchanges).toBe(0);
});
