import { useState } from 'react';
import { knownTitle, symbolParts } from '../data';
import { logoOf } from '../data/logos';

const PATH = `${import.meta.env.BASE_URL}logos/`;
const hue = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

/** The round picture of a market. Without a logo it has the first letters, as many as fit. */
export function SymbolLogo({
  id,
  size,
  title,
  letters,
}: {
  id: string;
  size: number;
  /** What the exchange says it is, null when it is a coin. Missing: looked up. */
  title?: string | null;
  letters?: string;
}) {
  const [broken, setBroken] = useState('');
  const logo = broken === id ? null : logoOf(id, title === undefined ? knownTitle(id) : title);
  const box = { width: size, height: size };
  if (logo && 'files' in logo) {
    const two = logo.files.length === 2;
    return (
      <span className={`symbol-logo${two ? ' two' : ''}`} style={box} aria-hidden="true">
        {logo.files.map((f) => (
          <img
            key={f}
            src={PATH + f}
            alt=""
            draggable={false}
            loading="lazy"
            onError={() => setBroken(id)}
          />
        ))}
      </span>
    );
  }
  const text = logo ? logo.text : (letters ?? symbolParts(id).base).slice(0, size < 24 ? 1 : 4);
  const background = logo
    ? logo.color
    : size < 24
      ? `hsl(${hue(symbolParts(id).base)} 45% 42%)`
      : undefined;
  return (
    <span
      className={`symbol-logo text${background ? ' colour' : ''}`}
      style={{
        ...box,
        background,
        fontSize: size * (text.length > 2 ? 0.3 : text.length > 1 ? 0.42 : 0.55),
      }}
      aria-hidden="true"
    >
      {text}
    </span>
  );
}
