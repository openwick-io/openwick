import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OAuthError, TokenStore, loopbackOrWebRedirectOk, s256 } from './tokens.mjs';

const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'; // RFC 7636 appendix B
const REDIRECT = 'http://127.0.0.1:5555/callback';

function clock() {
  const c = { t: 1_000_000 };
  c.now = () => c.t;
  return c;
}
const throwsCode = (fn, code) =>
  assert.throws(fn, (e) => e instanceof OAuthError && e.code === code, `expected ${code}`);

function code(ts, over = {}) {
  return ts.createCode({
    clientId: 'openwick-app',
    redirectUri: REDIRECT,
    challenge: CHALLENGE,
    userId: 'u1',
    scope: 'read:profile',
    ...over,
  });
}

test('s256 matches the RFC 7636 vector', () => assert.equal(s256(VERIFIER), CHALLENGE));

test('authorization code + PKCE succeeds once, then the replay revokes the family', () => {
  const ts = new TokenStore();
  const c = code(ts);
  const args = { code: c, verifier: VERIFIER, redirectUri: REDIRECT, clientId: 'openwick-app' };
  const out = ts.exchangeCode(args);
  assert.match(out.response.access_token, /^owk_/);
  assert.match(out.response.refresh_token, /^owkr_/);
  assert.ok(ts.verifyAccess(out.response.access_token));
  throwsCode(() => ts.exchangeCode(args), 'invalid_grant');
  assert.equal(ts.verifyAccess(out.response.access_token), null);
});

test('rejects wrong verifier, redirect, client and expired code', () => {
  const ts = new TokenStore();
  const base = { verifier: VERIFIER, redirectUri: REDIRECT, clientId: 'openwick-app' };
  throwsCode(
    () => ts.exchangeCode({ ...base, code: code(ts), verifier: 'x'.repeat(50) }),
    'invalid_grant',
  );
  throwsCode(
    () => ts.exchangeCode({ ...base, code: code(ts), redirectUri: 'http://127.0.0.1:1/callback' }),
    'invalid_grant',
  );
  throwsCode(
    () => ts.exchangeCode({ ...base, code: code(ts), clientId: 'other' }),
    'invalid_grant',
  );
  throwsCode(
    () => ts.exchangeCode({ ...base, code: code(ts), verifier: 'short' }),
    'invalid_request',
  );
  const c = clock();
  const ts2 = new TokenStore({ now: c.now });
  const cd = code(ts2);
  c.t += 61_000;
  throwsCode(() => ts2.exchangeCode({ ...base, code: cd }), 'invalid_grant');
});

test('refresh rotates; reuse of the old token revokes the whole family', () => {
  const ts = new TokenStore();
  const first = ts.issue('u1', 's').response;
  const second = ts.refresh(first.refresh_token).response;
  assert.notEqual(second.refresh_token, first.refresh_token);
  assert.ok(ts.verifyAccess(second.access_token));
  // attacker (or buggy client) replays the old one
  throwsCode(() => ts.refresh(first.refresh_token), 'invalid_grant');
  assert.equal(ts.stats.reuseDetected, 1);
  assert.equal(ts.verifyAccess(second.access_token), null);
  throwsCode(() => ts.refresh(second.refresh_token), 'invalid_grant');
  assert.equal(ts.activeFamilies().length, 0);
});

test('access tokens expire; refresh tokens expire after 30 days', () => {
  const c = clock();
  const ts = new TokenStore({ now: c.now, accessTtlSec: 10 });
  const t = ts.issue('u1', 's').response;
  assert.ok(ts.verifyAccess(t.access_token));
  c.t += 10_001;
  assert.equal(ts.verifyAccess(t.access_token), null);
  c.t += 31 * 24 * 3600_000;
  throwsCode(() => ts.refresh(t.refresh_token), 'invalid_grant');
});

test('expireAccessTokens is a test hook that leaves refresh working', () => {
  const ts = new TokenStore();
  const t = ts.issue('u1', 's').response;
  ts.expireAccessTokens();
  assert.equal(ts.verifyAccess(t.access_token), null);
  assert.ok(ts.verifyAccess(ts.refresh(t.refresh_token).response.access_token));
});

test('revoke kills the family and tolerates unknown tokens', () => {
  const ts = new TokenStore();
  const t = ts.issue('u1', 's').response;
  ts.revoke('owkr_unknown');
  ts.revoke(t.refresh_token);
  assert.equal(ts.verifyAccess(t.access_token), null);
  assert.equal(ts.activeFamilies().length, 0);
});

test('device flow: pending, slow_down, approve, success; denial and expiry', () => {
  const c = clock();
  const ts = new TokenStore({ now: c.now });
  const d = ts.startDevice({
    clientId: 'openwick-app',
    scope: 's',
    deviceName: 'x',
    intervalSec: 5,
  });
  assert.match(d.userCode, /^[A-Z]{4}-[A-Z]{4}$/);
  const poll = () => ts.pollDevice({ deviceCode: d.deviceCode, clientId: 'openwick-app' });
  throwsCode(poll, 'authorization_pending');
  c.t += 1000;
  throwsCode(poll, 'slow_down'); // polled before the interval
  c.t += 10_000;
  throwsCode(poll, 'authorization_pending');
  assert.equal(ts.approveDevice(d.userCode.toLowerCase(), 'u1'), true);
  c.t += 10_000;
  assert.ok(poll().response.access_token);
  throwsCode(poll, 'invalid_grant'); // single use

  const d2 = ts.startDevice({ clientId: 'openwick-app', scope: 's', deviceName: 'x' });
  ts.approveDevice(d2.userCode, 'u1', true);
  c.t += 10_000;
  throwsCode(
    () => ts.pollDevice({ deviceCode: d2.deviceCode, clientId: 'openwick-app' }),
    'access_denied',
  );

  const d3 = ts.startDevice({ clientId: 'openwick-app', scope: 's', deviceName: 'x', ttlSec: 5 });
  c.t += 6000;
  throwsCode(
    () => ts.pollDevice({ deviceCode: d3.deviceCode, clientId: 'openwick-app' }),
    'expired_token',
  );
  assert.equal(ts.approveDevice('NOPE-NOPE', 'u1'), false);
});

test('redirect_uri allow-list: loopback 127.0.0.1 only, no other hosts', () => {
  for (const ok of [
    'http://127.0.0.1:1234/callback',
    'openwick://auth/callback',
    'http://localhost:5181/',
  ])
    assert.equal(loopbackOrWebRedirectOk(ok), true, ok);
  for (const bad of [
    'http://127.0.0.1:1234/other',
    'https://evil.example/callback',
    'http://127.0.0.1.evil.example/callback',
    'http://user@127.0.0.1:1/callback',
    'javascript:alert(1)',
    'nonsense',
  ])
    assert.equal(loopbackOrWebRedirectOk(bad), false, bad);
});
