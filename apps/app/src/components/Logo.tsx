/**
 * Placeholder brand mark: a single candle wick inside a rounded tile. The website team is
 * designing the final logo; swap this component's SVG when it lands.
 */
export function Logo({ size = 26, withText = false }: { size?: number; withText?: boolean }) {
  return (
    <span className="logo" aria-label="Openwick">
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="var(--logo-bg)" />
        <rect x="15" y="5" width="2" height="22" rx="1" fill="var(--accent)" />
        <rect x="11" y="10" width="10" height="11" rx="2" fill="var(--accent)" />
      </svg>
      {withText && <span className="logo-text">openwick</span>}
    </span>
  );
}
