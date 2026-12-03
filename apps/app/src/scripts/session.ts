import { useCallback, useEffect, useState } from 'react';
import { loadCatalogue, type Catalogue } from './catalogue';
import type { LibrarySnapshot } from './types';

/** The bundled offline copy: a separate chunk, only fetched when the library dialog opens. */
export const loadBundledSnapshot = async (): Promise<LibrarySnapshot> =>
  (await import('../generated/library-snapshot.json')).default as unknown as LibrarySnapshot;

let cache: { url: string; promise: Promise<Catalogue> } | null = null;

/** One catalogue load per session and URL; `force` retries (e.g. after being offline). */
export function getCatalogue(baseUrl: string, force = false): Promise<Catalogue> {
  if (!force && cache?.url === baseUrl) return cache.promise;
  const promise = loadCatalogue({ baseUrl, loadSnapshot: loadBundledSnapshot });
  cache = { url: baseUrl, promise };
  promise.catch(() => {
    if (cache?.promise === promise) cache = null;
  });
  return promise;
}

export type CatalogueState =
  | { status: 'loading' }
  | { status: 'ready'; catalogue: Catalogue }
  | { status: 'error'; message: string };

export function useCatalogue(baseUrl: string) {
  const [state, setState] = useState<CatalogueState>({ status: 'loading' });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setState({ status: 'loading' });
    getCatalogue(baseUrl, n > 0).then(
      (catalogue) => live && setState({ status: 'ready', catalogue }),
      (e) =>
        live && setState({ status: 'error', message: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
    };
  }, [baseUrl, n]);
  return { state, reload: useCallback(() => setN((x) => x + 1), []) };
}
