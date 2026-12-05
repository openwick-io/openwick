/** PKCE (RFC 7636, S256) and random-string helpers. Pure: no DOM, only Web Crypto (browser, Tauri, Node 20). */

const UNRESERVED = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';

/** Base64url without padding (RFC 4648 section 5). */
export function base64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomBytes(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n));
}

/** Random string of `len` unreserved characters, uniformly distributed (rejection sampling). */
export function randomString(len: number): string {
  let out = '';
  while (out.length < len) {
    for (const b of randomBytes(len * 2)) {
      if (b < 256 - (256 % UNRESERVED.length) && out.length < len)
        out += UNRESERVED[b % UNRESERVED.length];
    }
  }
  return out;
}

/** `code_verifier`: 43..128 unreserved characters. Default 64 (~380 bits). */
export function createVerifier(len = 64): string {
  if (len < 43 || len > 128) throw new RangeError('code_verifier must be 43..128 characters');
  return randomString(len);
}

/** `code_challenge` = BASE64URL(SHA256(ASCII(verifier))). */
export async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

export interface Pkce {
  verifier: string;
  challenge: string;
  method: 'S256';
}

export async function createPkce(): Promise<Pkce> {
  const verifier = createVerifier();
  return { verifier, challenge: await challengeFor(verifier), method: 'S256' };
}

/** CSRF `state`: opaque, unguessable. */
export function createState(): string {
  return base64url(randomBytes(24));
}

/** Constant-time-ish string comparison for `state` checks. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
