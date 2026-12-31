import { expect, test, type Page } from '@playwright/test';
import { openApp } from './lib/app';

/** Marketplace inside the Indicators window: public listings of openwick.io (mocked here, tests never use the live network), only when signed in. */

const creator = { username: 'ada', display_name: 'Ada' };
const summary = (slug: string, title: string, kind: 'indicator' | 'strategy') => ({
  id: `l_${slug}`,
  slug,
  title,
  summary: `${title} summary`,
  kind,
  version: 2,
  license: 'MIT',
  creator,
  forks: 3,
  tags: ['rsi'],
  preview: [1, 2, 3, 2],
  params: [{ name: 'length', def: 14 }],
});

const LIST = [
  summary('rsi-1', 'Simple RSI', 'indicator'),
  summary('cross-1', 'Two file cross', 'strategy'),
  {
    ...summary('pro-1', 'Pro Scalper', 'strategy'),
    from_price_cents: 1900,
    currency: 'USD',
    source_mode: 'closed',
  },
];
const DETAIL: Record<string, unknown> = {
  'rsi-1': { ...LIST[0], files: { 'main.star': 'plot(rsi(close, 14))\n' } },
  'pro-1': { ...LIST[2] },
  'cross-1': {
    ...LIST[1],
    files: {
      'main.star':
        'load("lib/a.star", "f")\nfast = f(close)\nslow = ema(close, param("slow", 26))\nplot("Fast", fast)\nup = crossover(fast, slow)\ndown = crossunder(fast, slow)\nfor i in range(len(close)):\n  if up[i]:\n    signal(i, "buy")\n  elif down[i]:\n    signal(i, "close")\n',
      'lib/a.star': 'def f(x):\n  return ema(x, param("fast", 9))\n',
    },
    sample: {
      symbol: 'BTCUSDT',
      interval: '1h',
      bars: 1000,
      stats: { trades: 12, win_rate: 58, net_return_pct: 4.2, max_drawdown_pct: 3.1 },
      equity: [
        [1, 1],
        [2, 1.1],
      ],
    },
  },
};

const asked: string[] = [];

async function mockSite(page: Page) {
  asked.length = 0;
  await page.route('https://openwick.io/api/v1/listings**', async (route) => {
    const url = new URL(route.request().url());
    const slug = url.pathname.split('/listings/')[1];
    const headers = { 'access-control-allow-origin': '*' };
    if (slug) {
      const d = DETAIL[decodeURIComponent(slug)];
      return route.fulfill({ status: d ? 200 : 404, json: d ?? {}, headers });
    }
    asked.push(url.search);
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    const kind = url.searchParams.get('kind');
    let items = LIST.filter(
      (l) => (!q || l.title.toLowerCase().includes(q)) && (!kind || l.kind === kind),
    );
    if (url.searchParams.get('sort') === 'name')
      items = [...items].sort((a, b) => a.title.localeCompare(b.title));
    // two pages when nothing is asked for: the second one answers "Show more"
    const paged = !q && !kind && !url.searchParams.get('cursor');
    const rest = !q && !kind && url.searchParams.get('cursor') === 'c2';
    const out = paged ? items.slice(0, 2) : rest ? items.slice(2) : items;
    return route.fulfill({
      json: { items: out, total: items.length, next_cursor: paged ? 'c2' : null },
      headers,
    });
  });
}

test.describe.configure({ mode: 'serial' });

const item = (page: Page, slug: string) => page.getByTestId(`library-item-ml:${slug}`);

async function openMarket(page: Page) {
  await page.getByTestId('marketplace-open').click();
  await expect(page.getByTestId('library-dialog')).toBeVisible();
}

test.describe('Marketplace in the app', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('market-test-init')) {
        window.sessionStorage.setItem('market-test-init', '1');
        window.localStorage.removeItem('openwick.studio.v1');
        window.localStorage.removeItem('openwick.scripts.v1');
      }
    });
    await mockSite(page);
  });

  test('the top bar says Marketplace, it is the first section and shows listings without an account', async ({
    page,
  }) => {
    await openApp(page, { symbol: 'BTCUSDT', tf: '1h' });
    await expect(page.getByTestId('marketplace-open')).toContainText('Marketplace');
    await openMarket(page);
    await expect(page.locator('.lib-nav button').first()).toContainText('Marketplace');
    await expect(page.locator('.lib-nav button').first()).toHaveClass(/active/);
    await expect(item(page, 'rsi-1').getByTestId('marketplace-tag')).toBeVisible();
    expect(asked.length).toBeGreaterThan(0); // signed out, and the listings still load
    // signing in is only offered, for what you buy later
    await page.getByTestId('market-connect').click();
    await expect(page.getByTestId('auth-dialog')).toBeVisible();
  });

  test('signed in, the connect hint is gone', async ({ page }) => {
    await page.goto('/?demo=1&mockmarket=1&symbol=BTCUSDT&tf=1h');
    await expect(page.getByTestId('drawbar')).toBeVisible();
    await openMarket(page);
    await expect(item(page, 'rsi-1')).toBeVisible();
    await expect(page.getByTestId('market-connect')).toHaveCount(0);
  });

  test.describe('browsing', () => {
    test.beforeEach(async ({ page }) => {
      await openApp(page, { symbol: 'BTCUSDT', tf: '1h' });
      await openMarket(page);
    });

    test('opens on the Marketplace: tagged listings, pages, search and kind go to the server', async ({
      page,
    }) => {
      await expect(item(page, 'rsi-1').getByTestId('marketplace-tag')).toBeVisible();
      await expect(item(page, 'cross-1')).toBeVisible();
      await expect(item(page, 'pro-1')).toHaveCount(0); // second page
      await page.getByTestId('market-more').click();
      await expect(item(page, 'pro-1')).toBeVisible();
      await page.getByTestId('library-search').fill('simple');
      await expect(item(page, 'cross-1')).toHaveCount(0);
      await expect(item(page, 'rsi-1')).toBeVisible();
      expect(asked.some((q) => q.includes('q=simple'))).toBe(true);
      await page.getByTestId('library-search').fill('');
      await page
        .getByTestId('library-dialog')
        .getByRole('button', { name: 'Strategies', exact: true })
        .click();
      await expect.poll(() => asked.some((q) => q.includes('kind=strategy'))).toBe(true);
      await page.getByTestId('market-sort').selectOption('name');
      await expect.poll(() => asked.some((q) => q.includes('sort=name'))).toBe(true);
    });

    test('Everything on this device does not include marketplace listings', async ({ page }) => {
      await page.getByTestId('library-tab-all').click();
      await expect(page.getByTestId('marketplace-tag')).toHaveCount(0);
    });

    test('a single-file indicator: add to chart, install for offline use, uninstall', async ({
      page,
    }) => {
      await item(page, 'rsi-1').click();
      await page.getByTestId('market-install').click();
      await expect(page.getByRole('button', { name: 'Installed ✓' })).toBeVisible();
      await page.getByTestId('library-tab-installed').click();
      await expect(page.getByText('Simple RSI').first()).toBeVisible();
      await page.getByTestId('library-tab-market').click();
      await item(page, 'rsi-1').click();
      await page.getByRole('button', { name: 'Uninstall' }).click();
      await expect(page.getByTestId('market-install')).toBeVisible();
      await page.getByTestId('market-add-chart').click();
      await expect(page.getByText('Simple RSI added')).toBeVisible();
    });

    test('an installed copy older than the listing shows an Update', async ({ page }) => {
      await page.evaluate(() =>
        localStorage.setItem(
          'openwick.scripts.v1',
          JSON.stringify({
            installed: {
              'market:rsi-1': {
                id: 'market:rsi-1',
                name: 'Simple RSI',
                kind: 'indicator',
                category: 'rsi',
                version: '1',
                author: 'Ada',
                license: 'MIT',
                description: '',
                sha256: '',
                source: 'plot(close)',
                params: [],
                installedAt: 1,
              },
            },
            mine: [],
          }),
        ),
      );
      await page.reload();
      await openMarket(page);
      await expect(item(page, 'rsi-1').getByText('Update')).toBeVisible();
    });

    test('a multi-file listing shows file tabs and opens in the Studio as a local copy', async ({
      page,
    }) => {
      await item(page, 'cross-1').click();
      await expect(page.getByTestId('market-detail')).toContainText("Author's test");
      await page.getByRole('tab', { name: 'lib/a.star' }).click();
      await expect(page.getByTestId('market-detail')).toContainText('def f(x)');
      await expect(page.locator('.mk-files .tk-f').first()).toHaveCSS('display', 'inline'); // not a style of the trade panel
      await page.getByTestId('market-open-studio').click();
      await expect(page.getByTestId('studio-view')).toBeVisible();
      await expect(page.getByTestId('studio-project-select')).toContainText('Two file cross');
      await expect(page.getByLabel('Source of main.star')).toHaveValue(/signal\(i, "buy"/);
    });

    test('a multi-file listing goes on the chart, stays there after a reload, and has the settings of all files', async ({
      page,
    }) => {
      await item(page, 'cross-1').click();
      await page.getByTestId('market-add-chart').click();
      await expect(page.getByText('Two file cross added')).toBeVisible();
      const row = page.locator('.legend-row', { hasText: 'Two file cross' });
      const works = async () => {
        await expect(page.locator('.st-stats').first()).toContainText('Trades');
        await expect(row.first()).toContainText(/\d/);
        await expect(row.first()).not.toContainText('error');
      };
      await works();
      await page.reload();
      await works();
      await row.first().hover();
      await row
        .first()
        .getByRole('button', { name: /settings/i })
        .click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByLabel('Slow')).toHaveValue('26');
      await expect(dialog.getByLabel('Fast')).toHaveValue('9'); // from lib/a.star
    });

    test('a multi-file listing can be installed: its files, the chart and the Studio', async ({
      page,
    }) => {
      await item(page, 'cross-1').click();
      await page.getByTestId('market-install').click();
      await page.reload();
      await openMarket(page);
      await page.getByTestId('library-tab-installed').click();
      await page.getByTestId('library-item-lib:market:cross-1').click();
      await page.getByRole('button', { name: 'View source' }).click();
      await page.getByRole('tab', { name: 'lib/a.star' }).click();
      await expect(page.getByLabel('Source of lib/a.star (read-only)')).toContainText('def f(x)');
      await expect(page.getByRole('button', { name: 'Open in editor' })).toHaveCount(0);
      await page.getByRole('button', { name: 'Open in Studio' }).click();
      await expect(page.getByLabel('Source of main.star')).toHaveValue(/load\("lib\/a.star"/);
      await page.reload();
      await openMarket(page);
      await page.getByTestId('library-tab-installed').click();
      await page.getByTestId('library-item-lib:market:cross-1').click();
      await page.getByTestId('library-add').click();
      await expect(page.locator('.st-stats').first()).toContainText('Trades');
    });

    test('a multi-file listing works on a phone, where there is no Studio', async ({ browser }) => {
      const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      });
      const phone = await ctx.newPage();
      await mockSite(phone);
      await phone.goto('/?demo=1&symbol=BTCUSDT&tf=1h');
      await phone.getByTestId('ph-tab-market').tap();
      await item(phone, 'cross-1').getByRole('button').first().tap();
      await expect(phone.getByTestId('market-open-studio')).toHaveCount(0);
      await phone.getByTestId('market-add-chart').tap();
      await phone.getByTestId('ph-tab-chart').tap();
      const row = phone.locator('.legend-row', { hasText: 'Two file cross' });
      await expect(row.first()).toContainText(/\d/);
      await ctx.close();
    });

    test('a paid listing shows its price and only opens openwick.io in the browser', async ({
      page,
    }) => {
      await page.getByTestId('market-more').click();
      await expect(item(page, 'pro-1').getByText('$19')).toBeVisible();
      await item(page, 'pro-1').click();
      const link = page.getByTestId('market-open-web');
      await expect(link).toHaveAttribute('href', 'https://openwick.io/s/pro-1');
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(page.getByTestId('market-open-studio')).toHaveCount(0);
      await expect(page.getByTestId('market-add-chart')).toHaveCount(0);
      await expect(page.getByTestId('market-install')).toHaveCount(0);
    });
  });
});
