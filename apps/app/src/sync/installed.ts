import { isNewerVersion, sha256Hex, type Catalogue } from '../scripts/catalogue';
import type { InstalledScript } from '../scripts/types';

/**
 * A script that comes from the account and says it is from the library: it has to be the one that is in the library. False for
 * a version that does not exist or has other code. What cannot be compared is accepted: older versions, the marketplace, another
 * library, and everything while the library is not reachable. Scripts run in the sandbox in any case.
 */
export async function checkInstalled(
  s: InstalledScript,
  load: (force: boolean) => Promise<Catalogue>,
): Promise<boolean> {
  const find = async (force: boolean) => {
    const cat = await load(force).catch(() => null);
    return cat?.source === 'live' ? cat.index.scripts.find((e) => e.id === s.id) : undefined;
  };
  let entry = await find(false);
  // Maybe it came out after the list was loaded.
  if (entry && isNewerVersion(s.version, entry.version)) entry = await find(true);
  if (!entry || isNewerVersion(entry.version, s.version)) return true;
  if (entry.version !== s.version) return false;
  return (await sha256Hex(new TextEncoder().encode(s.source))) === entry.sha256;
}
