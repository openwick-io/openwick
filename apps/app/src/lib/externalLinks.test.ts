import { describe, expect, it } from 'vitest';
import { externalLinkTarget } from './externalLinks';

const ORIGIN = 'http://tauri.localhost';

function click(
  a: { href: string; target?: string } | null,
  extra: { button?: number; defaultPrevented?: boolean } = {},
) {
  const anchor = a && { href: new URL(a.href, ORIGIN).href, target: a.target ?? '' };
  const target = { closest: (sel: string) => (sel === 'a[href]' ? anchor : null) };
  return externalLinkTarget(
    {
      button: extra.button ?? 0,
      defaultPrevented: extra.defaultPrevented ?? false,
      target,
    } as unknown as MouseEvent,
    ORIGIN,
  );
}

describe('externalLinkTarget', () => {
  it('sends new-tab links to the browser', () => {
    expect(click({ href: 'https://openwick.io/strategies', target: '_blank' })).toBe(
      'https://openwick.io/strategies',
    );
  });
  it('sends links to other sites to the browser, even without a target', () => {
    expect(click({ href: 'https://openwick.io/dashboard' })).toBe('https://openwick.io/dashboard');
  });
  it('leaves links inside the app alone', () => {
    expect(click({ href: '/#chart' })).toBeNull();
  });
  it('ignores non-web links, other buttons, handled clicks and clicks outside links', () => {
    expect(click({ href: 'mailto:hi@example.com', target: '_blank' })).toBeNull();
    expect(click({ href: 'https://openwick.io', target: '_blank' }, { button: 1 })).toBeNull();
    expect(
      click({ href: 'https://openwick.io', target: '_blank' }, { defaultPrevented: true }),
    ).toBeNull();
    expect(click(null)).toBeNull();
  });
});
