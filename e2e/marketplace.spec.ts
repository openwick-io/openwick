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
  { ...summary('pro-1', 'Pro Scalper', 'strategy'), price_cents: 1900, source_mode: 'closed' },
];
const DETAIL: Record<string, unknown> = {
  'rsi-1': { ...LIST[0], files: { 'main.star': 'plot(rsi(close, 14))\n' } },
  'pro-1': { ...LIST[2] },
  'cross-1': {
    ...LIST[1],
    files: {
      'main.star': 'load("lib/a.star", "f")\nsignal("buy", close)\n',
      'lib/a.star': 'def f():\n  return 1\n',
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

async function mockSite(page: Page) {
  await page.route('https://openwick.io/api/v1/listings**', async (route) => {
    const url = new URL(route.request().url());
    const slug = url.pathname.split('/listings/')[1];
    const headers = { 'access-control-allow-origin': '*' };
    if (slug) {
      const d = DETAIL[decodeURIComponent(slug)];
      return route.fulfill({ status: d ? 200 : 404, json: d ?? {}, headers });
    }
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    const kind = url.searchParams.get('kind');
    const items = LIST.filter(
      (l) => (!q || l.title.toLowerCase().includes(q)) && (!kind || l.kind === kind),
    );
    return route.fulfill({ json: { items, total: items.length, next_cursor: null }, headers });
  });
}

const item = (page: Page, slug: string) => page.getByTestId(`library-item-ml:${slug}`);

async function openMarket(page: Page) {
  await page.getByRole('button', { name: 'Indicators' }).first().click();
  await expect(page.getByTestId('library-dialog')).toBeVisible();
  await page.getByTestId('library-tab-market').click();
}

test.describe('marketplace in the Indicators window', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('market-test-init')) {
        window.sessionStorage.setItem('market-test-init', '1');
        window.localStorage.removeItem('openwick.studio.v1');
      }
    });
    await mockSite(page);
  });

  test('there is no separate Marketplace button, and nothing from the marketplace when signed out', async ({
    page,
  }) => {
    await openApp(page, { symbol: 'BTCUSDT', tf: '1h' });
    await expect(page.getByTestId('marketplace-open')).toHaveCount(0);
    await page.getByRole('button', { name: 'Indicators' }).first().click();
    await expect(page.getByTestId('library-dialog')).toBeVisible();
    await expect(page.getByTestId('marketplace-tag')).toHaveCount(0);
    await page.getByTestId('library-tab-market').click();
    await expect(page.getByText('The Marketplace needs an Openwick account.')).toBeVisible();
  });

  test.describe('signed in', () => {
    test.beforeEach(async ({ page }) => {
      await page.goto('/?demo=1&mockmarket=1&symbol=BTCUSDT&tf=1h');
      await expect(page.getByTestId('drawbar')).toBeVisible();
      await openMarket(page);
    });

    test('listings carry a Marketplace tag and can be searched', async ({ page }) => {
      await expect(item(page, 'rsi-1')).toBeVisible();
      await expect(item(page, 'rsi-1').getByTestId('marketplace-tag')).toBeVisible();
      await page
        .getByPlaceholder(/search/i)
        .first()
        .fill('simple');
      await expect(item(page, 'cross-1')).toHaveCount(0);
      await expect(item(page, 'rsi-1')).toBeVisible();
    });

    test('a single-file indicator can be put on the chart', async ({ page }) => {
      await item(page, 'rsi-1').click();
      await page.getByTestId('market-add-chart').click();
      await expect(page.getByText('Simple RSI added')).toBeVisible();
    });

    test('a multi-file listing shows file tabs and opens in the Studio as a local copy', async ({
      page,
    }) => {
      await item(page, 'cross-1').click();
      await expect(page.getByTestId('market-detail')).toContainText("Author's test");
      await expect(page.getByTestId('market-add-chart')).toHaveCount(0);
      await page.getByRole('tab', { name: 'lib/a.star' }).click();
      await expect(page.getByTestId('market-detail')).toContainText('def f()');
      await page.getByTestId('market-open-studio').click();
      await expect(page.getByTestId('studio-view')).toBeVisible();
      await expect(page.getByTestId('studio-project-select')).toContainText('Two file cross');
      await expect(page.getByLabel('Source of main.star')).toHaveValue(/signal\("buy"/);
    });

    test('a paid listing is tagged and only opens openwick.io in the browser', async ({ page }) => {
      await expect(item(page, 'pro-1').getByText('Paid')).toBeVisible();
      await item(page, 'pro-1').click();
      const link = page.getByTestId('market-open-web');
      await expect(link).toHaveAttribute('href', 'https://openwick.io/s/pro-1');
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(page.getByTestId('market-open-studio')).toHaveCount(0);
      await expect(page.getByTestId('market-add-chart')).toHaveCount(0);
    });
  });
});
