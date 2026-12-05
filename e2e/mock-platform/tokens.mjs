// Token logic of the mock platform (docs/AUTH.md section 5). Pure and clock-injectable, so it is unit-tested
// (tokens.test.mjs) without HTTP. NOT a security reference: it only has to behave like the real platform
// for the app's tests.
import { createHash, randomBytes } from 'node:crypto';

export class OAuthError extends Error {
  constructor(code, description, status = 400) {
    super(description || code);
    this.code = code;
    this.status = status;
  }
}

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const b64url = (buf) => buf.toString('base64url');
export const s256 = (verifier) => b64url(createHash('sha256').update(verifier).digest());
const rand = (prefix, n = 32) => `${prefix}${b64url(randomBytes(n))}`;

export const CODE_TTL_MS = 60_000;
export const REFRESH_TTL_MS = 30 * 24 * 3600_000;
const DEVICE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ';

export function loopbackOrWebRedirectOk(uri) {
  let u;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.protocol === 'openwick:') return u.host === 'auth' && u.pathname === '/callback';
  if (u.protocol !== 'http:' || u.username || u.password || u.hash) return false;
  // RFC 8252 loopback: exactly 127.0.0.1 + /callback, any port. Web builds: localhost origins (dev only).
  if (u.hostname === '127.0.0.1') return u.pathname === '/callback';
  return u.hostname === 'localhost';
}

export class TokenStore {
  constructor({ now = Date.now, accessTtlSec = 3600 } = {}) {
    this.now = now;
    this.accessTtlSec = accessTtlSec;
    this.reset();
  }

  reset() {
    this.codes = new Map(); // code -> record
    this.access = new Map(); // hash -> {userId, scope, family, expiresAt}
    this.refreshTokens = new Map(); // hash -> {family, userId, scope, used, expiresAt}
    this.families = new Map(); // id -> {userId, revoked, deviceName, createdAt}
    this.devices = new Map(); // device_code -> record
    this.stats = { refreshes: 0, reuseDetected: 0, revokes: 0, tokenExchanges: 0 };
  }

  // -- authorization code + PKCE
  createCode({ clientId, redirectUri, challenge, userId, scope, deviceName }) {
    const code = rand('code_', 24);
    this.codes.set(code, {
      clientId,
      redirectUri,
      challenge,
      userId,
      scope,
      deviceName,
      expiresAt: this.now() + CODE_TTL_MS,
      used: false,
    });
    return code;
  }

  exchangeCode({ code, verifier, redirectUri, clientId }) {
    const rec = this.codes.get(code);
    if (!rec) throw new OAuthError('invalid_grant', 'unknown code');
    if (rec.used) {
      // RFC 6749 4.1.2: a replayed code revokes what it produced.
      if (rec.family) this.revokeFamily(rec.family);
      throw new OAuthError('invalid_grant', 'code already used');
    }
    rec.used = true;
    if (rec.expiresAt < this.now()) throw new OAuthError('invalid_grant', 'code expired');
    if (rec.clientId !== clientId) throw new OAuthError('invalid_grant', 'client mismatch');
    if (rec.redirectUri !== redirectUri)
      throw new OAuthError('invalid_grant', 'redirect_uri mismatch');
    if (!verifier || verifier.length < 43 || verifier.length > 128)
      throw new OAuthError('invalid_request', 'bad code_verifier');
    if (s256(verifier) !== rec.challenge)
      throw new OAuthError('invalid_grant', 'PKCE verification failed');
    this.stats.tokenExchanges++;
    const out = this.issue(rec.userId, rec.scope, null, rec.deviceName);
    rec.family = out.family;
    return out;
  }

  // -- issuing / refreshing
  issue(userId, scope, family = null, deviceName = 'unknown device') {
    const fam = family ?? rand('fam_', 9);
    if (!this.families.has(fam))
      this.families.set(fam, { userId, revoked: false, deviceName, createdAt: this.now() });
    const accessToken = rand('owk_');
    const refreshToken = rand('owkr_');
    this.access.set(sha256(accessToken), {
      userId,
      scope,
      family: fam,
      expiresAt: this.now() + this.accessTtlSec * 1000,
    });
    this.refreshTokens.set(sha256(refreshToken), {
      family: fam,
      userId,
      scope,
      used: false,
      expiresAt: this.now() + REFRESH_TTL_MS,
    });
    return {
      family: fam,
      response: {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: this.accessTtlSec,
        refresh_token: refreshToken,
        scope,
      },
      userId,
    };
  }

  refresh(refreshToken) {
    const rec = this.refreshTokens.get(sha256(refreshToken ?? ''));
    if (!rec) throw new OAuthError('invalid_grant', 'unknown refresh token');
    if (this.families.get(rec.family)?.revoked) throw new OAuthError('invalid_grant', 'revoked');
    if (rec.used) {
      // Reuse of a rotated token: assume theft, kill the whole family.
      this.stats.reuseDetected++;
      this.revokeFamily(rec.family);
      throw new OAuthError('invalid_grant', 'refresh token reuse detected');
    }
    if (rec.expiresAt < this.now()) throw new OAuthError('invalid_grant', 'refresh token expired');
    rec.used = true;
    this.stats.refreshes++;
    return this.issue(rec.userId, rec.scope, rec.family);
  }

  verifyAccess(token) {
    const rec = this.access.get(sha256(token ?? ''));
    if (!rec || rec.expiresAt <= this.now()) return null;
    if (this.families.get(rec.family)?.revoked) return null;
    return rec;
  }

  revokeFamily(id) {
    const f = this.families.get(id);
    if (f && !f.revoked) {
      f.revoked = true;
      this.stats.revokes++;
    }
  }

  /** RFC 7009: unknown tokens are not an error. */
  revoke(token) {
    const h = sha256(token ?? '');
    const r = this.refreshTokens.get(h) ?? this.access.get(h);
    if (r) this.revokeFamily(r.family);
  }

  activeFamilies() {
    return [...this.families.entries()]
      .filter(([, f]) => !f.revoked)
      .map(([id, f]) => ({ id, ...f }));
  }

  /** Test hook: every access token becomes expired (clients must refresh). */
  expireAccessTokens() {
    for (const r of this.access.values()) r.expiresAt = 0;
  }

  // -- device flow (RFC 8628)
  startDevice({ clientId, scope, deviceName, intervalSec = 1, ttlSec = 600 }) {
    const deviceCode = rand('dc_', 24);
    let userCode = '';
    for (let i = 0; i < 8; i++) {
      userCode += DEVICE_ALPHABET[randomBytes(1)[0] % DEVICE_ALPHABET.length];
      if (i === 3) userCode += '-';
    }
    this.devices.set(deviceCode, {
      clientId,
      scope,
      deviceName,
      userCode,
      intervalMs: intervalSec * 1000,
      expiresAt: this.now() + ttlSec * 1000,
      lastPoll: 0,
      userId: null,
      denied: false,
    });
    return { deviceCode, userCode, intervalSec, expiresIn: ttlSec };
  }

  approveDevice(userCode, userId, deny = false) {
    for (const d of this.devices.values()) {
      if (d.userCode === String(userCode).toUpperCase().trim() && d.expiresAt > this.now()) {
        if (deny) d.denied = true;
        else d.userId = userId;
        return true;
      }
    }
    return false;
  }

  pollDevice({ deviceCode, clientId }) {
    const d = this.devices.get(deviceCode);
    if (!d || d.clientId !== clientId) throw new OAuthError('invalid_grant', 'unknown device_code');
    if (d.expiresAt <= this.now()) {
      this.devices.delete(deviceCode);
      throw new OAuthError('expired_token');
    }
    const t = this.now();
    if (d.lastPoll && t - d.lastPoll < d.intervalMs) {
      d.lastPoll = t;
      d.intervalMs += 5000; // RFC 8628 3.5
      throw new OAuthError('slow_down');
    }
    d.lastPoll = t;
    if (d.denied) {
      this.devices.delete(deviceCode);
      throw new OAuthError('access_denied');
    }
    if (!d.userId) throw new OAuthError('authorization_pending');
    this.devices.delete(deviceCode);
    return this.issue(d.userId, d.scope, null, d.deviceName);
  }
}
