import { expect, test, type Page } from '@playwright/test';
import { openApp } from './lib/app';

/** Marketplace dialog: browse the public listings of openwick.io (mocked here, tests never use the live network) and open one in the Studio. */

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
  preview: [1, 2, 3, 2],
  params: [{ name: 'length', def: 14 }],
});

const LIST = [
  summary('rsi-1', 'Simple RSI', 'indicator'),
  summary('cross-1', 'Two file cross', 'strategy'),
];
const DETAIL: Record<string, unknown> = {
  'rsi-1': { ...LIST[0], files: { 'main.star': 'plot(rsi(close, 14))\n' } },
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

test.describe('marketplace', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('market-test-init')) {
        window.sessionStorage.setItem('market-test-init', '1');
        window.localStorage.removeItem('openwick.studio.v1');
      }
    });
    await mockSite(page);
    await openApp(page, { symbol: 'BTCUSDT', tf: '1h' });
    await page.getByTestId('marketplace-open').click();
    await expect(page.getByTestId('market-dialog')).toBeVisible();
  });

  test('lists listings, filters by kind and searches', async ({ page }) => {
    await expect(page.getByTestId('market-item-rsi-1')).toBeVisible();
    await expect(page.getByTestId('market-item-cross-1')).toBeVisible();
    await page.getByTestId('market-dialog').getByRole('button', { name: 'Strategies' }).click();
    await expect(page.getByTestId('market-item-rsi-1')).toHaveCount(0);
    await page
      .getByTestId('market-dialog')
      .getByRole('button', { name: 'All', exact: true })
      .click();
    await page.getByTestId('market-search').fill('simple');
    await expect(page.getByTestId('market-item-cross-1')).toHaveCount(0);
    await expect(page.getByTestId('market-item-rsi-1')).toBeVisible();
    await page.getByTestId('market-search').fill('zzz');
    await expect(page.getByText('Nothing matches your search.')).toBeVisible();
  });

  test('a single-file indicator can be put on the chart', async ({ page }) => {
    await page.getByTestId('market-item-rsi-1').click();
    await expect(page.getByTestId('market-detail')).toContainText('Simple RSI');
    await page.getByTestId('market-add-chart').click();
    await expect(page.getByTestId('market-dialog')).toHaveCount(0);
    await expect(page.getByText('Simple RSI added')).toBeVisible();
  });

  test('a multi-file listing shows file tabs and opens in the Studio as a local copy', async ({
    page,
  }) => {
    await page.getByTestId('market-item-cross-1').click();
    await expect(page.getByTestId('market-detail')).toContainText('Author');
    await expect(page.getByTestId('market-add-chart')).toHaveCount(0);
    await page.getByRole('tab', { name: 'lib/a.star' }).click();
    await expect(page.getByTestId('market-detail')).toContainText('def f()');
    await page.getByTestId('market-open-studio').click();
    await expect(page.getByTestId('studio-view')).toBeVisible();
    await expect(page.getByTestId('studio-project-select')).toContainText('Two file cross');
    await expect(page.getByLabel('Source of main.star')).toHaveValue(/signal\("buy"/);
  });
});
