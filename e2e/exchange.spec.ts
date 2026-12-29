import { expect, test, type Page } from '@playwright/test';

/**
 * Exchange accounts in the desktop app. The Rust side is faked in the page and keeps an account, so this tests the
 * interface and what it asks for. What happens to a request after that is tested in `crates/exchange`.
 */

const HOUR = 3_600_000;
const CORS = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
const PERP = 'bitget:BTCUSDT.P';

const EXCHANGES = [
  { id: 'bitget', name: 'Bitget', passphrase: true, demo: true, spot: true, futures: true },
  { id: 'kraken', name: 'Kraken', passphrase: false, demo: false, spot: true, futures: false },
].map((b) => ({
  protect: b.futures,
  guard: b.futures ? 'swap' : 'none',
  replace: false,
  leverage: b.futures,
  margin_mode: b.futures,
  ...b,
}));
const DEMO = {
  id: 'a1',
  exchange: 'bitget',
  name: 'My Bitget',
  env: 'demo',
  trading: true,
  max_value: null,
  ask: 'never',
};
const LIVE = { ...DEMO, id: 'a2', name: 'Savings', env: 'live', trading: false, ask: 'all' };

interface Setup {
  accounts?: object[];
  chosen?: string;
  questions?: object[];
  /** The question in the other window. */
  page?: object;
  /** Connecting works. */
  accepts?: boolean;
  /** What the next command ends with. */
  result?: object | null;
  slow?: number;
  /** Changes what the exchange reports. */
  snapshot?: object;
  /** So many times the markets cannot be read. */
  marketsFail?: number;
}

async function fakeDesktop(page: Page, setup: Setup) {
  await page.addInitScript(
    ({ exchanges, setup }) => {
      if (setup.chosen) localStorage.setItem('openwick.exchange', setup.chosen);
      const calls: { cmd: string; args: Record<string, unknown> }[] = [];
      const market = {
        symbol: 'BTCUSDT',
        product: 'linear',
        base: 'BTC',
        quote: 'USDT',
        tick: '0.1',
        contract: '1',
        step: '0.001',
        min_qty: '0.001',
        max_qty: null,
        max_market_qty: null,
        min_value: '5',
        max_leverage: '20',
        open: true,
      };
      const limit = {
        venue_id: '77',
        client_id: null,
        market: { symbol: 'BTCUSDT', product: 'linear' },
        side: 'buy',
        qty: '0.01',
        filled: '0',
        price: '49500',
        take_profit: null,
        stop_loss: null,
        reduce: false,
        trigger: false,
        plain: true,
        post: false,
        whole: false,
        grid: null,
      };
      const guard = {
        ...limit,
        venue_id: '88',
        side: 'sell',
        price: null,
        trigger: true,
        plain: false,
        whole: true,
        reduce: true,
        take_profit: '52000',
        stop_loss: '48000',
      };
      const snapshot = {
        balances: [{ asset: 'USDT', total: '10000', free: '9000' }],
        positions: [
          {
            venue_id: null,
            symbol: 'BTCUSDT',
            dir: 'long',
            qty: '0.2',
            entry: '49900',
            mark: '50000',
            pnl: '20',
            leverage: '10',
            margin: 'isolated',
            liquidation: '45100',
            take_profit: '52000',
            stop_loss: '48000',
          },
        ],
        orders: [limit, guard] as Record<string, unknown>[],
        hedge: false,
        settings: [{ symbol: 'BTCUSDT', leverage: '10', margin: 'isolated' }],
        partial: false,
      };
      Object.assign(snapshot, setup.snapshot);
      let fails = setup.marketsFail ?? 0;
      let questions = setup.questions ?? [];
      let accounts = (setup.accounts ?? []) as Record<string, unknown>[];
      const run = (c: Record<string, unknown>) => {
        if (setup.result !== undefined) return setup.result;
        if (c.do === 'cancel') snapshot.orders = snapshot.orders.filter((o) => o.venue_id !== c.id);
        if (c.do === 'amend')
          snapshot.orders = snapshot.orders.map((o) =>
            o.venue_id === c.id ? { ...o, price: c.price ?? o.price, qty: c.qty ?? o.qty } : o,
          );
        return { result: 'accepted', note: null };
      };
      const answers: Record<string, (a: Record<string, unknown>) => unknown> = {
        exchange_overview: () => ({ exchanges, accounts: [...accounts], live_orders: false }),
        exchange_markets: () => {
          if (fails-- > 0) throw 'Bitget did not answer.';
          return [market];
        },
        exchange_snapshot: () => ({ snapshot: structuredClone(snapshot), questions }),
        exchange_history: () => [
          {
            id: 'x',
            at: 1_700_000_000_000,
            env: 'demo',
            market: { symbol: 'BTCUSDT', product: 'linear' },
            what: 'Buy 0.2 BTC',
            state: 'rejected',
            reason: 'Not enough money.',
          },
        ],
        exchange_questions: () => questions,
        exchange_dismiss: () => {
          questions = [];
          return true;
        },
        exchange_run: (a) => run(a.command as Record<string, unknown>),
        exchange_connect: (a) => {
          if (!setup.accepts) throw 'Bitget does not know this key.';
          const e = a.entered as Record<string, unknown>;
          const made = {
            id: 'new',
            exchange: e.exchange,
            name: e.name,
            env: e.env,
            trading: e.env === 'demo',
            max_value: null,
            ask: 'never',
          };
          accounts = [...accounts, made];
          return made;
        },
        exchange_save: (a) => {
          const next = a.account as Record<string, unknown>;
          accounts = accounts.map((x) => (x.id === next.id ? next : x));
          return next;
        },
        exchange_remove: (a) => {
          accounts = accounts.filter((x) => x.id !== a.account);
          return null;
        },
        exchange_rights: () => ({ trade: true, withdraw: null, ip_bound: null }),
        trusted_state: () => setup.page ?? null,
        trusted_answer: () => null,
        trusted_close: () => null,
        keychain_get: () => null,
      };
      let n = 0;
      Object.assign(window, {
        calls,
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
          transformCallback: () => ++n,
          unregisterCallback: () => undefined,
          invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
            calls.push({ cmd, args });
            if (cmd === 'exchange_run' && setup.slow)
              await new Promise((r) => setTimeout(r, setup.slow));
            const f = answers[cmd];
            if (!f) throw `no ${cmd} here`;
            return f(args);
          },
        },
      });
    },
    { exchanges: EXCHANGES, setup },
  );
  await page.routeWebSocket(/^wss:\/\//, (ws) => {
    ws.onMessage((m) => {
      if (!ws.url().includes('bitget') || !String(m).startsWith('{')) return;
      for (const arg of (JSON.parse(String(m)) as { args: { topic: string }[] }).args)
        if (arg.topic === 'ticker')
          ws.send(
            JSON.stringify({
              arg,
              data: [
                {
                  lastPrice: '50000',
                  openPrice24h: '49000',
                  highPrice24h: '51000',
                  lowPrice24h: '48000',
                  price24hPcnt: '0.02',
                  turnover24h: '1000000',
                },
              ],
            }),
          );
    });
  });
  await page.route(/^https:\/\//, (route) => {
    const u = new URL(route.request().url());
    if (!u.hostname.endsWith('bitget.com')) return route.abort();
    if (u.pathname.endsWith('/instruments')) {
      const perp = u.searchParams.get('category') !== 'SPOT';
      const data = [
        {
          symbol: 'BTCUSDT',
          baseCoin: 'BTC',
          quoteCoin: 'USDT',
          status: 'online',
          type: 'perpetual',
          perp,
        },
      ];
      return route.fulfill({ headers: CORS, body: JSON.stringify({ code: '00000', data }) });
    }
    const end = Number(u.searchParams.get('endTime') ?? Date.now());
    const data = Array.from({ length: Number(u.searchParams.get('limit') ?? 100) }, (_, i) => {
      const t = Math.floor(end / HOUR) * HOUR - i * HOUR;
      const p = 50_000 + (i === 0 ? 0 : Math.sin(i / 7) * 900);
      return [t, p, p + 60, p - 60, p, 12, 0].map(String);
    });
    return route.fulfill({ headers: CORS, body: JSON.stringify({ code: '00000', data }) });
  });
}
const open = async (page: Page, setup: Setup, symbol = PERP) => {
  await fakeDesktop(page, setup);
  await page.goto(`/?symbol=${symbol}&tf=1h`);
  await expect(page.getByTestId('drawbar')).toBeVisible();
  await page.getByTestId('bottom-tab-trade').click();
};
type Call = { cmd: string; args: { command?: Record<string, unknown> } & Record<string, unknown> };
const calls = (page: Page, cmd: string) =>
  page.evaluate(
    (c) => (window as unknown as { calls: Call[] }).calls.filter((x) => x.cmd === c),
    cmd,
  );
const commands = async (page: Page) =>
  (await calls(page, 'exchange_run')).map((c) => c.args.command);

test.describe('exchange accounts', () => {
  test('choosing an account shows its position and orders, and says which money it is', async ({
    page,
  }) => {
    await open(page, { accounts: [DEMO, LIVE] });
    // Offered next to the two ways to begin, and later in the menu.
    await page.locator('.bp-empty').getByTestId('account-a2').click();
    await expect(page.getByTestId('account-menu').first()).toContainText('Real money');
    await page.getByTestId('account-menu').first().click();
    await page.getByTestId('account-a1').click();
    // The bar has room for everything.
    const bar = (await page.locator('.tp-bar').boundingBox())!;
    const pl = (await page.getByTestId('account-pl').boundingBox())!;
    expect(pl.x + pl.width).toBeLessThanOrEqual(bar.x + bar.width);
    expect(bar.height).toBeLessThan(45);
    const row = page.getByTestId(`position-${PERP}`);
    await expect(row).toContainText('0.2');
    await expect(row).toContainText('10x isolated');
    await expect(page.getByTestId('account-menu').first()).toContainText('Exchange demo');
    await page.getByTestId('trade-orders').click();
    await expect(page.getByTestId('order-price-77')).toContainText('49,500');
    await page.getByTestId('trade-history').click();
    await expect(page.getByText('Not enough money.')).toBeVisible();
  });

  test('an order goes to the exchange, without a guess about fees', async ({ page }) => {
    await open(page, { accounts: [DEMO], chosen: 'a1' });
    await expect(page.getByTestId('ticket')).toContainText('Exchange demo');
    await expect(page.getByTestId('ticket-long-liquidation')).toHaveCount(0);
    await page.getByTestId('ticket-limit').click();
    await page.getByTestId('ticket-price').fill('49000');
    await page.getByTestId('ticket-unit').click();
    await page.getByTestId('ticket-unit-base').click();
    await page.getByTestId('ticket-size').fill('0.01');
    await page.getByTestId('ticket-long').click();
    await expect(page.getByTestId('toast-exchange')).toContainText('Exchange demo');
    expect(await commands(page)).toEqual([
      {
        do: 'place',
        ask: {
          market: { symbol: 'BTCUSDT', product: 'linear' },
          dir: 'long',
          action: 'open',
          size: { unit: 'base', value: '0.01' },
          kind: { type: 'limit', price: '49000' },
          tif: 'gtc',
          take_profit: null,
          stop_loss: null,
        },
      },
    ]);
  });

  test('a short grid goes to the exchange as one command', async ({ page }) => {
    await open(page, { accounts: [DEMO], chosen: 'a1' });
    await page.getByTestId('ticket-grid').click();
    await page.getByTestId('ticket-from').fill('51000');
    await page.getByTestId('ticket-to').fill('60000');
    await page.getByTestId('ticket-count').fill('8');
    await page.getByTestId('ticket-unit').click();
    await page.getByTestId('ticket-unit-quote').click();
    await page.getByTestId('ticket-size').fill('1000');
    await page.getByTestId('ticket-short').click();
    await expect.poll(() => commands(page)).toHaveLength(1);
    expect((await commands(page))[0]).toMatchObject({
      do: 'grid',
      grid: { dir: 'short', action: 'open', from: '51000', to: '60000', count: 8 },
    });
  });

  test('the price of an order can be changed, and ✕ cancels it', async ({ page }) => {
    await open(page, { accounts: [DEMO], chosen: 'a1' });
    await page.getByTestId('trade-orders').click();
    await page.getByTestId('order-price-77').click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('49200');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('order-price-77')).toContainText('49,200');
    await page.getByTestId('cancel-77').click();
    await expect(page.getByTestId('order-price-77')).toHaveCount(0);
    expect(await commands(page)).toEqual([
      { do: 'amend', id: '77', price: '49200', qty: null },
      { do: 'cancel', id: '77' },
    ]);
  });

  test('removing the stop loss keeps the take profit', async ({ page }) => {
    await open(page, { accounts: [DEMO], chosen: 'a1' });
    await page.getByTestId('trade-orders').click();
    await page.getByTestId('cancel-88:sl').click();
    await expect
      .poll(() => commands(page))
      .toEqual([
        { do: 'protect', symbol: 'BTCUSDT', dir: 'long', take_profit: '52000', stop_loss: null },
      ]);
  });

  test('a refusal is shown in the words of the exchange', async ({ page }) => {
    await open(page, {
      accounts: [DEMO],
      chosen: 'a1',
      result: { result: 'rejected', reason: 'Not enough margin.' },
    });
    await page.getByTestId(`close-${PERP}`).click();
    await expect(page.getByTestId('toast-exchange')).toContainText('Not enough margin.');
  });

  test('an order nobody knows about is asked about until it is settled', async ({ page }) => {
    await open(page, {
      accounts: [DEMO],
      chosen: 'a1',
      questions: [
        {
          id: 'q1',
          at: 1,
          market: { symbol: 'BTCUSDT', product: 'linear' },
          what: 'Buy 0.1 BTC',
          state: 'unknown',
          note: 'No answer.',
        },
      ],
    });
    const box = page.getByTestId('exchange-question').first();
    await expect(box).toContainText('Buy 0.1 BTC');
    await page.getByTestId('exchange-unlock').first().click();
    await expect(page.getByTestId('exchange-question')).toHaveCount(0);
  });

  test('a real account is view only: nothing can be sent', async ({ page }) => {
    await open(page, { accounts: [LIVE], chosen: 'a2' });
    await expect(page.getByTestId('account-menu').first()).toContainText('Real money');
    await expect(page.getByText('This account is view only.')).toBeVisible();
    await expect(page.getByTestId('ticket-long')).toBeDisabled();
    await expect(page.getByTestId(`position-${PERP}`)).toBeVisible();
    await expect(page.getByTestId(`close-${PERP}`)).toBeHidden();
    await page.getByTestId('trade-orders').click();
    await expect(page.getByTestId('order-77')).toContainText('49,500');
    await expect(page.getByTestId('cancel-77')).toBeHidden();
    await expect(page.getByTestId('order-price-77')).toHaveCount(0);
    expect(await commands(page)).toEqual([]);
  });

  test('dragging a line on the chart moves the order, and it stays while the exchange thinks', async ({
    page,
  }) => {
    await open(page, { accounts: [DEMO], chosen: 'a1', slow: 1200 });
    await page.getByTestId('trade-orders').click();
    const price = page.getByTestId('order-price-77');
    await expect(price).toContainText('49,500');
    const canvas = page.getByLabel('Price chart').first();
    const box = (await canvas.boundingBox())!;
    // Where the line is: found with the cursor, which turns into a hand there.
    const x = box.x + 300;
    let y = 0;
    for (let at = box.y + 60; at < box.y + 460; at += 3) {
      await page.mouse.move(x, at);
      if ((await canvas.evaluate((e) => getComputedStyle(e).cursor)) === 'ns-resize') {
        y = at;
        break;
      }
    }
    expect(y).toBeGreaterThan(0);
    await page.mouse.move(x, y + 1);
    await page.mouse.down();
    await page.mouse.move(x, y + 41, { steps: 5 });
    await page.mouse.up();
    // Not confirmed yet, and already shown where it was put.
    await expect(price).not.toContainText('49,500', { timeout: 900 });
    await expect.poll(() => commands(page)).toHaveLength(1);
    const [c] = await commands(page);
    expect(c).toMatchObject({ do: 'amend', id: '77', qty: null });
    expect(Number(c!.price)).toBeLessThan(49_500);
    await expect(page.getByTestId('toast-exchange')).toBeVisible();
    await expect(price).toContainText(Number(c!.price).toLocaleString('en-US'));
  });

  test('unknown leverage and margin mode are asked for, never guessed', async ({ page }) => {
    await open(page, {
      accounts: [DEMO],
      chosen: 'a1',
      snapshot: { positions: [], orders: [], settings: [] },
    });
    // A cost says nothing without the leverage.
    await page.getByTestId('ticket-size').fill('100');
    await expect(page.getByTestId('ticket-long')).toBeDisabled();
    await expect(page.getByTestId('ticket-long-why')).toContainText('leverage first');
    await expect(page.getByTestId('ticket-margin-mode')).toHaveValue('');
    await expect(page.getByTestId('ticket-leverage')).toHaveValue('');
    await page.getByTestId('ticket-margin-mode').selectOption('cross');
    await page.waitForTimeout(300);
    expect(await commands(page)).toEqual([]);
    await page.getByTestId('ticket-leverage').fill('5');
    await page.getByTestId('ticket-leverage').press('Enter');
    await expect
      .poll(() => commands(page))
      .toEqual([{ do: 'leverage', symbol: 'BTCUSDT', leverage: '5', margin: 'cross' }]);
  });

  test('fixed leverage values end at what the market allows', async ({ page }) => {
    await open(page, { accounts: [DEMO], chosen: 'a1' });
    await page.getByTestId('ticket-leverage').click();
    await expect(page.getByTestId('ticket-leverage-25')).toHaveCount(0);
    await page.getByTestId('ticket-leverage-20').click();
    await expect
      .poll(() => commands(page))
      .toEqual([{ do: 'leverage', symbol: 'BTCUSDT', leverage: '20', margin: 'isolated' }]);
  });

  test('markets that cannot be read at first come later, and the reason is shown', async ({
    page,
  }) => {
    await open(page, { accounts: [DEMO], chosen: 'a1', marketsFail: 1 });
    await expect(page.getByTestId('trade-panel')).toContainText('Bitget did not answer.');
    await expect(page.getByTestId(`position-${PERP}`)).toBeVisible({ timeout: 9000 });
  });

  test('the chart of another exchange offers the market of the exchange', async ({ page }) => {
    await open(page, { accounts: [DEMO], chosen: 'a1' }, 'bybit:BTCUSDT.P');
    await page.getByTestId('ticket-elsewhere').click();
    await expect(page.locator('.symbol-btn')).toContainText('Bitget');
    await expect(page.getByTestId('ticket-long')).toBeVisible();
  });

  test('two buttons to begin with, and connecting happens in the app', async ({ page }) => {
    await open(page, { accepts: true });
    const panel = page.locator('.bp-empty');
    await expect(panel.getByRole('button')).toHaveText(['New paper account', 'Connect exchange']);
    await panel.getByTestId('account-connect').click();
    // The chart shows Bitget, so that is the one.
    await expect(page.getByTestId('exchange-bitget')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('connect-key')).toBeFocused();
    await page.keyboard.type('my-key 1 s');
    await page.getByTestId('connect-secret').fill('my-secret');
    await page.getByTestId('connect-passphrase').fill('my-pass');
    // A click next to the dialog does not throw away what was typed.
    await page.mouse.click(5, 400);
    await expect(page.getByTestId('connect-key')).toHaveValue('my-key 1 s');
    await page.getByTestId('connect-send').click();
    await expect(page.getByTestId('exchange-dialog')).toHaveCount(0);
    await expect(page.getByTestId('account-menu').first()).toContainText('Exchange demo');
    await expect(page.getByTestId(`position-${PERP}`)).toBeVisible();
    expect((await calls(page, 'exchange_connect')).map((c) => c.args.entered)).toEqual([
      {
        exchange: 'bitget',
        env: 'demo',
        name: 'Bitget',
        key: 'my-key 1 s',
        secret: 'my-secret',
        passphrase: 'my-pass',
        account: null,
      },
    ]);
    const kept = () => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    expect(await page.evaluate(kept)).not.toContain('my-');
    expect(await page.content()).not.toContain('my-secret');
  });

  test('a refused key stays in the dialog, and is gone for another exchange', async ({ page }) => {
    await open(page, {});
    await page.locator('.bp-empty').getByTestId('account-connect').click();
    await page.getByTestId('connect-key').fill('k');
    await page.getByTestId('connect-send').click();
    await expect(page.getByTestId('connect-error')).toHaveText('Bitget does not know this key.');
    await expect(page.getByTestId('connect-key')).toHaveValue('k');
    await page.getByTestId('exchange-kraken').click();
    await expect(page.getByTestId('connect-key')).toHaveValue('');
    await expect(page.getByTestId('connect-demo')).toBeDisabled();
    await expect(page.getByTestId('connect-passphrase')).toHaveCount(0);
    await expect(page.getByTestId('exchange-dialog')).toContainText('view only in this version');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('exchange-dialog')).toHaveCount(0);
  });

  test('a real account cannot be switched to trading in this version', async ({ page }) => {
    await open(page, { accounts: [LIVE], chosen: 'a2' });
    await page.getByTestId('account-settings').click();
    await expect(page.getByTestId('account-trading')).toBeDisabled();
    await expect(page.getByTestId('account-rights')).toContainText('does not tell Openwick');
  });

  test('settings: rename, then disconnect with a second click', async ({ page }) => {
    await open(page, { accounts: [DEMO], chosen: 'a1' });
    await page.getByTestId('account-settings').click();
    await page.getByTestId('account-name').fill('Swing');
    await page.getByTestId('account-save').click();
    await expect(page.getByTestId('exchange-settings')).toHaveCount(0);
    await expect(page.getByTestId('account-menu').first()).toContainText('Swing');
    await page.getByTestId('account-settings').click();
    await page.getByTestId('account-remove').click();
    expect(await calls(page, 'exchange_remove')).toHaveLength(0);
    await page.getByTestId('account-remove').click();
    await expect(page.locator('.bp-empty').getByTestId('paper-start')).toBeVisible();
  });

  test('a demo account that is view only is switched on with one click', async ({ page }) => {
    await open(page, { accounts: [{ ...DEMO, trading: false }], chosen: 'a1' });
    await page.getByTestId('exchange-view-only').click();
    await expect(page.getByTestId('exchange-view-only')).toHaveCount(0);
  });
});

test.describe('the window for confirmations', () => {
  test('confirm: Cancel has the focus, and Confirm waits a moment', async ({ page }) => {
    const show = {
      title: 'Buy 0.1 BTC',
      lines: [['Price', '50,000 USDT']],
      warnings: ['<b>Not HTML</b>'],
    };
    await fakeDesktop(page, {
      page: { id: 'c1', account: LIVE, exchange: 'Bitget', show },
    });
    await page.goto('/trusted.html');
    await expect(page.getByTestId('confirm-title')).toHaveText('Buy 0.1 BTC');
    await expect(page.getByTestId('confirm-no')).toBeFocused();
    await expect(page.getByText('<b>Not HTML</b>')).toBeVisible();
    await expect(page.getByTestId('confirm-yes')).toHaveText('Confirm');
    await page.getByTestId('confirm-yes').click();
    expect((await calls(page, 'trusted_answer'))[0]?.args).toEqual({ id: 'c1', yes: true });
  });
});
