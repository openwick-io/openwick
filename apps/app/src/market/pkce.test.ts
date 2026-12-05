import { describe, expect, it } from 'vitest';
import {
  base64url,
  challengeFor,
  createPkce,
  createState,
  createVerifier,
  safeEqual,
} from './pkce';

describe('pkce', () => {
  it('matches the RFC 7636 appendix B test vector', async () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    expect(await challengeFor(verifier)).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('creates verifiers of valid length and alphabet', () => {
    const v = createVerifier();
    expect(v.length).toBeGreaterThanOrEqual(43);
    expect(v).toMatch(/^[A-Za-z0-9\-._~]+$/);
    expect(() => createVerifier(42)).toThrow();
    expect(() => createVerifier(129)).toThrow();
    expect(createVerifier(128)).toHaveLength(128);
  });

  it('createPkce is self-consistent and random', async () => {
    const a = await createPkce();
    const b = await createPkce();
    expect(a.method).toBe('S256');
    expect(await challengeFor(a.verifier)).toBe(a.challenge);
    expect(a.verifier).not.toBe(b.verifier);
  });

  it('base64url has no padding or unsafe characters', () => {
    expect(base64url(new Uint8Array([251, 255, 254]))).toBe('-__-');
    expect(createState()).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it('safeEqual', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'ab')).toBe(false);
  });
});
