import { expect, test, type Locator, type Page } from '@playwright/test';
import { openApp } from './lib/app';

const [btc, eth, sol] = ['BTC', 'ETH', 'SOL'].map((x) => `watch-row-binance:${x}USDT`) as [
  string,
  string,
  string,
];
/** Everything in the list from top to bottom: folders by name, markets by their base. */
const rows = (page: Page) =>
  page.locator('.wl tbody tr').evaluateAll((all) =>
    all.flatMap((r) => {
      const id = (r as HTMLElement).dataset.testid ?? '';
      if (id.startsWith('watch-folder-')) return [id.slice(13)];
      const name = /:(\w+)USDT$/.exec(id)?.[1];
      return name ? [r.classList.contains('in-folder') ? `- ${name}` : name] : [];
    }),
  );
async function newFolder(page: Page, name: string) {
  await page.getByTestId('watch-new-folder').click();
  await page.getByLabel('Folder name').fill(name);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId(`watch-folder-${name}`)).toBeVisible();
}
/** `at`: 0 is the top of the target, 1 its bottom. */
async function drag(page: Page, from: Locator, to: Locator, at = 0.5) {
  const [a, b] = [(await from.boundingBox())!, (await to.boundingBox())!];
  await page.mouse.move(a.x + 40, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + b.height * at, { steps: 6 });
}

test('folders: create, sort by dragging, close, and all of it is still there later', async ({
  page,
}) => {
  await openApp(page);
  await newFolder(page, 'Majors');
  await newFolder(page, 'Alts');
  expect((await rows(page)).slice(0, 4)).toEqual(['Majors', 'Alts', 'BTC', 'ETH']);

  await drag(page, page.getByTestId(btc), page.getByTestId('watch-folder-Majors'));
  await expect(page.getByTestId('watch-folder-Majors')).toHaveClass(/drop-into/);
  await page.mouse.up();
  await drag(page, page.getByTestId(sol), page.getByTestId(btc), 0.2); // above BTC
  await page.mouse.up();
  expect((await rows(page)).slice(0, 5)).toEqual(['Majors', '- SOL', '- BTC', 'Alts', 'ETH']);
  // Dragging is not a click: the chart stays.
  await expect(page.locator('.symbol-name')).toContainText('BTC');

  await drag(
    page,
    page.getByTestId('watch-folder-Alts'),
    page.getByTestId('watch-folder-Majors'),
    0.2,
  );
  await page.mouse.up();
  await drag(page, page.getByTestId(sol), page.getByTestId(eth), 0.9); // out again, below ETH
  await page.mouse.up();
  expect((await rows(page)).slice(0, 5)).toEqual(['Alts', 'Majors', '- BTC', 'ETH', 'SOL']);

  // Escape stops a drag.
  await drag(page, page.getByTestId(eth), page.getByTestId('watch-folder-Majors'));
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect((await rows(page)).slice(2, 5)).toEqual(['- BTC', 'ETH', 'SOL']);

  await page.getByTestId('watch-folder-Majors').click();
  await expect(page.getByTestId(btc)).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('watch-folder-Majors')).toContainText('1');
  expect((await rows(page)).slice(0, 4)).toEqual(['Alts', 'Majors', 'ETH', 'SOL']);
});

test('folders: menu to move, rename and delete', async ({ page }) => {
  await openApp(page);
  await page.getByTestId(eth).click({ button: 'right' });
  const menu = page.getByTestId('watch-menu');
  await menu.getByRole('menuitem', { name: 'New folder' }).click();
  await page.getByLabel('Folder name').fill('Majors');
  await page.keyboard.press('Enter');
  expect((await rows(page)).slice(0, 3)).toEqual(['Majors', '- ETH', 'BTC']);

  await page.getByTestId(sol).click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Majors' }).click();
  await expect(menu).toHaveCount(0);
  expect((await rows(page)).slice(0, 3)).toEqual(['Majors', '- ETH', '- SOL']);

  await page.getByTestId('watch-folder-Majors').hover();
  await page.getByRole('button', { name: 'Options for Majors' }).click();
  await menu.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByLabel('Folder name').fill('Big');
  await page.keyboard.press('Escape'); // changed my mind
  await page.getByTestId('watch-folder-Majors').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByLabel('Folder name').fill('Big');
  await page.locator('.wl thead').click(); // a click elsewhere saves it
  await expect(page.getByTestId('watch-folder-Big')).toBeVisible();

  await page.getByTestId(sol).click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'No folder' }).click();
  await page.getByTestId('watch-folder-Big').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Delete folder' }).click();
  const all = await rows(page);
  expect(all).toHaveLength(10); // its markets stay
  expect(all).toEqual(expect.arrayContaining(['ETH', 'SOL']));
});

test('folders: the + of a folder adds to it', async ({ page }) => {
  await openApp(page);
  await newFolder(page, 'Majors');
  await page.getByTestId('watch-folder-Majors').hover();
  await page.getByRole('button', { name: 'Add symbol to Majors' }).click();
  await page.getByPlaceholder('Add to Majors').fill('LTC');
  await page.getByTestId('symbol-row-binance:LTCUSDT').click(); // new
  await page.getByPlaceholder('Add to Majors').fill('ETH');
  await page.getByTestId('symbol-row-binance:ETHUSDT').click(); // was on the list already
  await page.keyboard.press('Escape');
  expect((await rows(page)).slice(0, 4)).toEqual(['Majors', '- LTC', '- ETH', 'BTC']);
});
