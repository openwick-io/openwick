import { expect, test } from '@playwright/test';

test('removes everything from a shared browser, also what another tab has in memory', async ({
  context,
}) => {
  const a = await context.newPage();
  await a.goto('/?mock=1');
  await a.locator('.topbar').waitFor();
  await a.evaluate(() =>
    localStorage.setItem('openwick.drawings.binance:BTCUSDT', JSON.stringify([{ id: 'mine' }])),
  );
  const b = await context.newPage();
  await b.goto('/?mock=1');
  await b.locator('.topbar').waitFor();
  const again = b.waitForNavigation();

  await a.getByRole('button', { name: 'Settings' }).first().click();
  await a.locator('.settings-nav button', { hasText: 'Account' }).click();
  await a.getByTestId('remove-ask').click();
  await Promise.all([a.waitForNavigation(), a.getByTestId('remove-all').click()]);
  await again;
  for (const p of [a, b]) {
    await p.locator('.topbar').waitFor();
    expect(
      await p.evaluate(() => localStorage.getItem('openwick.drawings.binance:BTCUSDT')),
    ).toBeNull();
    expect(
      await p.evaluate(async () => (await indexedDB.databases()).map((d) => d.name)),
    ).not.toContain('openwick-sync');
  }
});
