import { useState } from 'react';

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || '?'
  );
}

/** The profile picture of the account, or the initials of the name. */
export function Avatar({ name, picture }: { name: string; picture?: string }) {
  const [broken, setBroken] = useState<string>();
  return picture && picture !== broken ? (
    <img className="avatar" src={picture} alt="" onError={() => setBroken(picture)} />
  ) : (
    <span className="avatar">{initials(name)}</span>
  );
}
