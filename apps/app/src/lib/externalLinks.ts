/**
 * The app's webview has no tabs: a link with `target="_blank"` (or to another site) does nothing there. In the
 * desktop and Android app such links go to the system browser instead.
 */

/** The URL to hand to the system browser for this click, or null to let the webview handle it. */
export function externalLinkTarget(
  e: Pick<MouseEvent, 'button' | 'defaultPrevented' | 'target'>,
  ownOrigin: string,
): string | null {
  if (e.defaultPrevented || e.button !== 0) return null;
  const el = e.target as Element | null;
  const a = el && typeof el.closest === 'function' ? el.closest('a[href]') : null;
  if (!a) return null;
  const href = (a as HTMLAnchorElement).href;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if ((a as HTMLAnchorElement).target !== '_blank' && url.origin === ownOrigin) return null;
  return url.href;
}

/** Route external links to `open` (the system browser). Returns the uninstall function. */
export function routeExternalLinks(
  open: (url: string) => Promise<unknown>,
  doc: Document = document,
): () => void {
  const onClick = (e: MouseEvent) => {
    const url = externalLinkTarget(e, doc.location.origin);
    if (!url) return;
    e.preventDefault();
    void open(url).catch((err: unknown) => console.error('could not open link', err));
  };
  doc.addEventListener('click', onClick);
  return () => doc.removeEventListener('click', onClick);
}

/** Opens a page in the browser, like a click on a link. */
export function openLink(url: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noreferrer';
  document.body.append(a);
  a.click();
  a.remove();
}
