import { useEffect } from 'react';
import type { useToasts } from '../components/Toasts';
import { useStorageState } from '../lib/storage';

type Toasts = ReturnType<typeof useToasts>;

const NAMES: [prefix: string, name: string][] = [
  ['openwick.workspace.', 'charts and layouts'],
  ['openwick.drawings.', 'drawings'],
  ['openwick.drawprefs', 'drawing settings'],
  ['openwick.nicknames', 'nicknames'],
  ['openwick.scripts.', 'scripts'],
  ['openwick.studio.', 'Studio projects'],
  ['openwick.alerts.', 'alerts'],
  ['openwick.themes', 'themes'],
  ['openwick.csv.', 'the list of imported data'],
];

/** "drawings and alerts" for the keys that could not be read. */
export function describeKeys(keys: readonly string[]): string {
  const names = [
    ...new Set(keys.map((k) => NAMES.find(([p]) => k.startsWith(p))?.[1] ?? 'settings')),
  ];
  return names.length < 2
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** Tells the user when data on this device cannot be saved or read. */
export function useStorageNotice(push: Toasts['push'], dismiss: Toasts['dismiss']): void {
  const { saving, broken } = useStorageState();

  useEffect(() => {
    if (saving === 'ok') return;
    const id = push({
      tone: 'error',
      sticky: true,
      testId: 'storage-full',
      title: 'Your latest changes are not saved',
      body:
        saving === 'full'
          ? 'Storage is full. Remove drawings, layouts or scripts you no longer need.'
          : 'This browser does not allow Openwick to save data.',
    });
    return () => dismiss(id);
  }, [saving, push, dismiss]);

  const what = describeKeys(broken);
  useEffect(() => {
    if (!what) return;
    const id = push({
      tone: 'error',
      sticky: true,
      testId: 'storage-broken',
      title: 'Some saved data could not be read',
      body: `This affects your ${what}. A copy of the old data was kept.`,
    });
    return () => dismiss(id);
  }, [what, push, dismiss]);
}
