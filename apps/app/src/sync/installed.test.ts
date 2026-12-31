import { expect, it } from 'vitest';
import { sha256Hex, type Catalogue } from '../scripts/catalogue';
import type { InstalledScript } from '../scripts/types';
import { checkInstalled } from './installed';

const code = 'plot("c", close)';
const script = (version: string, source = code, id = 'demo') =>
  ({ id, version, source, author: 'invented' }) as InstalledScript;

it('compares scripts from the account with the library', async () => {
  const sha256 = await sha256Hex(new TextEncoder().encode(code));
  const list = (version: string, source: 'live' | 'snapshot' = 'live') =>
    ({ source, index: { scripts: [{ id: 'demo', version, sha256 }] } }) as unknown as Catalogue;
  const now = async () => list('1.2.0');
  expect(await checkInstalled(script('1.2.0'), now)).toBe(true);
  expect(await checkInstalled(script('1.2.0', 'other code'), now)).toBe(false);
  expect(await checkInstalled(script('999.0.0'), now)).toBe(false);
  // Older, unknown, or the library is not reachable: there is nothing to compare with.
  expect(await checkInstalled(script('1.1.0', 'old code'), now)).toBe(true);
  expect(await checkInstalled(script('1.0.0', 'x', 'market:x'), now)).toBe(true);
  expect(await checkInstalled(script('999.0.0'), async () => list('1.2.0', 'snapshot'))).toBe(true);
  expect(await checkInstalled(script('999.0.0'), () => Promise.reject(new Error()))).toBe(true);
  // It came out after the list was loaded.
  const asked: boolean[] = [];
  const later = async (force: boolean) => (asked.push(force), list(force ? '1.3.0' : '1.2.0'));
  expect(await checkInstalled(script('1.3.0'), later)).toBe(true);
  expect(asked).toEqual([false, true]);
});
