// Mock Openwick platform for local development and Playwright (docs/AUTH.md sections 5 and 7).
// Plain Node, zero dependencies, no secrets, no network. `pnpm dev:platform` -> http://localhost:4390
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { OAuthError, TokenStore, loopbackOrWebRedirectOk } from './tokens.mjs';

const CLIENT_ID = 'openwick-app';

export const TEST_USER = {
  id: 'usr_test',
  email: 'test-user@example.com',
  username: 'test-user',
  display_name: 'Test User',
  avatar_url: null,
  role: 'user',
  is_creator: false,
  email_verified: true,
  created_at: '2026-01-01T00:00:00Z',
};

const LISTING = {
  id: 'lst_ema',
  slug: 'ema-cross-pro',
  kind: 'strategy',
  title: 'EMA Cross Pro',
  summary: 'Mock strategy served by the mock platform.',
  category: 'trend',
  tags: ['ema', 'trend'],
  markets: ['crypto'],
  symbols: ['BTCUSDT'],
  timeframe: '1h',
  rating_avg: 4.6,
  rating_count: 12,
  sales_count: 34,
  from_price_cents: 0,
  currency: 'USD',
  billing_from: 'monthly',
  creator: {
    username: 'mock-creator',
    display_name: 'Mock Creator',
    avatar_url: null,
    level: 'pro',
  },
  preview: [0.1, 0.3, 0.2, 0.5, 0.45, 0.7, 0.9],
};
const LISTINGS = [
  LISTING,
  {
    ...LISTING,
    id: 'lst_rsi',
    slug: 'rsi-bands',
    kind: 'indicator',
    title: 'RSI Bands',
    rating_avg: 4.2,
  },
];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function createPlatform({
  port = 4390,
  now = Date.now,
  accessTtlSec = 3600,
  log = () => {},
} = {}) {
  const tokens = new TokenStore({ now, accessTtlSec });
  const authRequests = new Map(); // id -> validated /authorize params
  let seq = 0;

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://localhost:${port}`);
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') return void res.writeHead(204).end();
    try {
      await route(req, res, url);
    } catch (e) {
      if (e instanceof OAuthError)
        return sendJson(res, e.status, { error: e.code, error_description: e.message });
      log('error', e);
      sendJson(res, 500, { error: 'server_error', message: String(e?.message ?? e) });
    }
  });

  function sendJson(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }
  function sendHtml(res, status, html) {
    res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Openwick mock platform</title>
<style>body{font:16px system-ui;background:#0b0c0e;color:#f1efea;display:grid;place-items:center;min-height:100vh;margin:0}
main{width:360px;padding:28px;border:1px solid #333;border-radius:12px;background:#131418}
h1{font-size:18px;margin:0 0 6px}p{color:#b9bcc3;font-size:14px}
a.btn,button{display:block;width:100%;box-sizing:border-box;margin-top:10px;padding:11px;border-radius:8px;border:1px solid #444;background:#191b20;color:inherit;font:inherit;text-align:center;text-decoration:none;cursor:pointer}
input{width:100%;box-sizing:border-box;padding:10px;border-radius:8px;border:1px solid #444;background:#0b0c0e;color:inherit;font:inherit;letter-spacing:.1em}
code{color:#ffb547}</style><main>${html}</main>`);
  }
  async function readBody(req) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    if ((req.headers['content-type'] ?? '').includes('json')) {
      try {
        return raw ? JSON.parse(raw) : {};
      } catch {
        throw new OAuthError('invalid_request', 'bad JSON');
      }
    }
    return Object.fromEntries(new URLSearchParams(raw));
  }
  function bearer(req) {
    const h = req.headers.authorization ?? '';
    return h.startsWith('Bearer ') ? h.slice(7) : null;
  }
  function requireUser(req, res) {
    const rec = tokens.verifyAccess(bearer(req));
    if (!rec) {
      res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
      sendJson(res, 401, { error: 'unauthorized', message: 'Not signed in or token invalid' });
      return null;
    }
    return rec;
  }
  const tokenBody = (out) => ({ ...out.response, user: TEST_USER });

  async function route(req, res, url) {
    const p = url.pathname;
    const m = req.method;

    if (p === '/health') return sendJson(res, 200, { ok: true });

    // ---- test hooks (never present on the real platform)
    if (p === '/__test/state')
      return sendJson(res, 200, {
        ...tokens.stats,
        activeFamilies: tokens.activeFamilies().length,
        accessTtlSec: tokens.accessTtlSec,
      });
    if (p === '/__test/reset' && m === 'POST') {
      tokens.reset();
      authRequests.clear();
      tokens.accessTtlSec = accessTtlSec;
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/__test/expire-access' && m === 'POST') {
      tokens.expireAccessTokens();
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/__test/config' && m === 'POST') {
      const b = await readBody(req);
      if (Number(b.accessTtlSec) > 0) tokens.accessTtlSec = Number(b.accessTtlSec);
      return sendJson(res, 200, { accessTtlSec: tokens.accessTtlSec });
    }
    if (p === '/__test/approve-device' && m === 'POST') {
      const b = await readBody(req);
      return sendJson(res, 200, { ok: tokens.approveDevice(b.user_code, TEST_USER.id) });
    }

    // ---- OAuth: authorization endpoint with a fake IdP
    if (p === '/oauth/authorize' && m === 'GET') {
      const q = url.searchParams;
      const fail = (msg) => sendHtml(res, 400, `<h1>Invalid request</h1><p>${esc(msg)}</p>`);
      if (q.get('client_id') !== CLIENT_ID) return fail('unknown client_id');
      if (q.get('response_type') !== 'code') return fail('response_type must be code');
      if (q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge'))
        return fail('PKCE S256 is required');
      if (!q.get('state')) return fail('state is required');
      const redirectUri = q.get('redirect_uri') ?? '';
      if (!loopbackOrWebRedirectOk(redirectUri)) return fail('redirect_uri not allowed');
      const id = `req${++seq}_${Math.random().toString(36).slice(2, 10)}`;
      authRequests.set(id, {
        redirectUri,
        challenge: q.get('code_challenge'),
        state: q.get('state'),
        scope: q.get('scope') || 'read:profile',
        deviceName: q.get('device_name') || 'unknown device',
      });
      const hint = q.get('provider');
      return sendHtml(
        res,
        200,
        `<h1>Sign in as test-user</h1>
<p><b>${esc(q.get('device_name') || 'An Openwick app')}</b> wants to read your profile, library and signals.
This is the mock platform: there is no real identity provider.</p>
<a class="btn" data-testid="idp-google" href="/oauth/idp?req=${id}&provider=google">Continue as test-user with Google${hint === 'google' ? ' (suggested)' : ''}</a>
<a class="btn" data-testid="idp-github" href="/oauth/idp?req=${id}&provider=github">Continue as test-user with GitHub${hint === 'github' ? ' (suggested)' : ''}</a>
<a class="btn" data-testid="idp-deny" href="/oauth/idp?req=${id}&deny=1">Cancel</a>`,
      );
    }
    if (p === '/oauth/idp' && m === 'GET') {
      const id = url.searchParams.get('req') ?? '';
      const r = authRequests.get(id);
      if (!r) return sendHtml(res, 400, '<h1>Unknown or expired request</h1>');
      authRequests.delete(id);
      const back = new URL(r.redirectUri);
      if (url.searchParams.get('deny')) {
        back.searchParams.set('error', 'access_denied');
        back.searchParams.set('error_description', 'Sign-in was cancelled.');
      } else {
        back.searchParams.set(
          'code',
          tokens.createCode({
            clientId: CLIENT_ID,
            redirectUri: r.redirectUri,
            challenge: r.challenge,
            userId: TEST_USER.id,
            scope: r.scope,
            deviceName: r.deviceName,
          }),
        );
      }
      back.searchParams.set('state', r.state);
      res.writeHead(302, { Location: back.toString(), 'Cache-Control': 'no-store' });
      return void res.end();
    }

    // ---- OAuth: token / device / revoke
    if (p === '/oauth/token' && m === 'POST') {
      const b = await readBody(req);
      switch (b.grant_type) {
        case 'authorization_code':
          return sendJson(
            res,
            200,
            tokenBody(
              tokens.exchangeCode({
                code: b.code,
                verifier: b.code_verifier,
                redirectUri: b.redirect_uri,
                clientId: b.client_id,
              }),
            ),
          );
        case 'refresh_token':
          return sendJson(res, 200, tokenBody(tokens.refresh(b.refresh_token)));
        case 'urn:ietf:params:oauth:grant-type:device_code':
          return sendJson(
            res,
            200,
            tokenBody(tokens.pollDevice({ deviceCode: b.device_code, clientId: b.client_id })),
          );
        default:
          throw new OAuthError('unsupported_grant_type');
      }
    }
    if (p === '/oauth/device' && m === 'POST') {
      const b = await readBody(req);
      if (b.client_id !== CLIENT_ID) throw new OAuthError('invalid_client', undefined, 401);
      const d = tokens.startDevice({
        clientId: b.client_id,
        scope: b.scope || 'read:profile',
        deviceName: b.device_name || 'unknown device',
      });
      const base = `http://localhost:${port}`;
      return sendJson(res, 200, {
        device_code: d.deviceCode,
        user_code: d.userCode,
        verification_uri: `${base}/device`,
        verification_uri_complete: `${base}/device?user_code=${d.userCode}`,
        interval: d.intervalSec,
        expires_in: d.expiresIn,
      });
    }
    if (p === '/device' && m === 'GET') {
      const code = url.searchParams.get('user_code') ?? '';
      return sendHtml(
        res,
        200,
        `<h1>Connect a device</h1><p>Enter the code shown in the Openwick app.</p>
<form method="post" action="/device"><input name="user_code" data-testid="device-code-input" value="${esc(code)}" placeholder="ABCD-EFGH" autocomplete="off">
<button name="action" value="approve" data-testid="device-approve">Approve as test-user</button>
<button name="action" value="deny" data-testid="device-deny">Deny</button></form>`,
      );
    }
    if (p === '/device' && m === 'POST') {
      const b = await readBody(req);
      const ok = tokens.approveDevice(b.user_code, TEST_USER.id, b.action === 'deny');
      return sendHtml(
        res,
        ok ? 200 : 400,
        ok
          ? `<h1 data-testid="device-done">${b.action === 'deny' ? 'Denied' : 'Approved'}</h1><p>You can return to the app.</p>`
          : '<h1>Unknown or expired code</h1>',
      );
    }
    if (p === '/oauth/revoke' && m === 'POST') {
      const b = await readBody(req);
      tokens.revoke(b.token);
      return sendJson(res, 200, {});
    }

    // ---- /api/v1
    if (p === '/api/v1/me' || p === '/api/v1/auth/me') {
      if (m === 'DELETE') {
        const rec = requireUser(req, res);
        if (!rec) return;
        tokens.revokeFamily(rec.family);
        return sendJson(res, 200, { ok: true });
      }
      const rec = requireUser(req, res);
      return rec && sendJson(res, 200, TEST_USER);
    }
    if (p === '/api/v1/sessions' && m === 'GET') {
      const rec = requireUser(req, res);
      if (!rec) return;
      return sendJson(res, 200, {
        items: tokens.activeFamilies().map((f) => ({
          id: f.id,
          device_name: f.deviceName,
          created_at: new Date(f.createdAt).toISOString(),
          current: f.id === rec.family,
        })),
      });
    }
    const sess = /^\/api\/v1\/sessions\/([^/]+)$/.exec(p);
    if (sess && m === 'DELETE') {
      if (!requireUser(req, res)) return;
      tokens.revokeFamily(sess[1]);
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/v1/listings' || p === '/api/v1/strategies') {
      const kind = url.searchParams.get('kind');
      return sendJson(res, 200, { items: LISTINGS.filter((l) => !kind || l.kind === kind) });
    }
    if (p === '/api/v1/subscriptions/feed') {
      if (!requireUser(req, res)) return;
      return sendJson(res, 200, {
        items: LISTINGS.map((l) => ({
          listing: l,
          kind: l.kind,
          tier: 'basic',
          status: 'active',
          symbols: l.symbols,
          timeframe: l.timeframe,
        })),
      });
    }
    if (p === '/api/v1/signals' || /^\/api\/v1\/listings\/[^/]+\/signals$/.test(p)) {
      if (!requireUser(req, res)) return;
      return sendJson(res, 200, { items: [] });
    }
    if (/^\/api\/v1\/listings\/[^/]+\/series$/.test(p)) {
      if (!requireUser(req, res)) return;
      return sendJson(res, 200, {
        bars: 0,
        duration_ms: 1,
        logs: [],
        signals: [],
        plots: [],
        hlines: [],
      });
    }
    if (p === '/api/v1/signals/stream') {
      if (!requireUser(req, res)) return;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
      });
      res.write(': mock stream\n\n');
      const t = setInterval(() => res.write(': ping\n\n'), 15_000);
      req.on('close', () => clearInterval(t));
      return;
    }

    sendJson(res, 404, { error: 'not_found' });
  }

  return {
    server,
    tokens,
    listen: () => new Promise((resolve) => server.listen(port, () => resolve(server.address()))),
    close: () => new Promise((resolve) => (server.closeAllConnections?.(), server.close(resolve))),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 4390);
  const p = createPlatform({ port, accessTtlSec: Number(process.env.ACCESS_TTL_SEC ?? 3600) });
  await p.listen();
  console.log(
    `Openwick mock platform on http://localhost:${port}  (not a real service; no secrets)`,
  );
}
