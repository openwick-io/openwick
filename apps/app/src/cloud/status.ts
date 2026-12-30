/**
 * How a part of the cloud is doing (today: account sync). Each part gives one of these; the button of the main view shows
 * the one that matters most, and the settings show a card for each (components/Cloud.tsx).
 */
export interface CloudStatus {
  kind: 'off' | 'ok' | 'busy' | 'problem';
  text: string;
}

const ORDER = ['problem', 'busy', 'ok', 'off'];
/** The part that needs the user most. `null` parts do not exist here. */
export const mostImportant = (parts: (CloudStatus | null)[]): CloudStatus | null =>
  parts
    .filter((x) => x !== null)
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))[0] ?? null;
