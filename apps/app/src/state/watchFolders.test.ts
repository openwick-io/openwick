import { describe, expect, it } from 'vitest';
import {
  addFolder,
  group,
  isFolder,
  moveFolder,
  newFolderId,
  placeSymbol,
  removeFolder,
  removeSymbol,
  renameFolder,
  sanitizeEntries,
  type Watch,
} from './watchFolders';

const [btc, eth, sol, xrp] = ['BTC', 'ETH', 'SOL', 'XRP'].map((x) => `binance:${x}USDT`) as [
  string,
  string,
  string,
  string,
];
const [A, B] = ['f-aaaaaaaa', 'f-bbbbbbbb'] as const;
const start = (): Watch =>
  addFolder(addFolder({ watchlist: [btc, eth, sol, xrp], watchFolders: [] }, A, 'Majors'), B, 'L1');
const show = (w: Watch) => {
  const g = group(w.watchlist, w.watchFolders);
  return [...g.folders.map((f) => [f.name, ...f.symbols]), g.loose];
};

describe('folders of the watchlist', () => {
  it('holds markets in the order of the list; every market is in one place', () => {
    let w = placeSymbol(placeSymbol(start(), sol, A), btc, A);
    expect(show(w)).toEqual([['Majors', sol, btc], ['L1'], [eth, xrp]]);
    w = placeSymbol(w, btc, A, { id: sol, after: false });
    expect(show(w)).toEqual([['Majors', btc, sol], ['L1'], [eth, xrp]]);
    w = placeSymbol(w, sol, B);
    expect(show(w)).toEqual([
      ['Majors', btc],
      ['L1', sol],
      [eth, xrp],
    ]);
    w = placeSymbol(w, sol, null, { id: eth, after: true });
    expect(show(w)).toEqual([['Majors', btc], ['L1'], [eth, sol, xrp]]);
    expect(placeSymbol(w, sol, A, { id: sol, after: true })).toBe(w);
    w = placeSymbol(w, 'bybit:XRPUSDT', B); // a new one
    expect(show(w)[1]).toEqual(['L1', 'bybit:XRPUSDT']);
  });

  it('a deleted folder leaves its markets on the list', () => {
    const w = removeFolder(placeSymbol(start(), eth, A), A);
    expect(show(w)).toEqual([['L1'], [btc, sol, xrp, eth]]);
    expect(w.watchFolders).toHaveLength(1);
  });

  it('a removed market is forgotten', () => {
    const w = removeSymbol(placeSymbol(start(), eth, A), eth);
    expect(show(w)).toEqual([['Majors'], ['L1'], [btc, sol, xrp]]);
    expect(w.watchFolders.every(isFolder)).toBe(true);
  });

  it('renames and moves folders', () => {
    const w = renameFolder(start(), A, '  Big   ones ');
    expect(show(moveFolder(w, A, { id: B, after: true })).slice(0, 2)).toEqual([
      ['L1'],
      ['Big ones'],
    ]);
    expect(show(moveFolder(w, B, { id: A, after: false }))[0]).toEqual(['L1']);
    expect(show(moveFolder(w, A))[1]).toEqual(['Big ones']);
    expect(renameFolder(w, A, '  ')).toBe(w);
    expect(addFolder(w, 'f-cccccccc', ' ')).toBe(w);
  });

  it('what is missing is ignored', () => {
    const entries = [
      { id: A, name: 'Majors' },
      { id: btc, in: 'f-zzzzzzzz' },
      { id: 'kraken:SOLUSD', in: A },
    ];
    expect(group([btc], entries)).toEqual({
      folders: [{ id: A, name: 'Majors', symbols: [] }],
      loose: [btc],
    });
  });

  it('reads only what is in order', () => {
    const good = [
      { id: A, name: 'Majors' },
      { id: btc, in: A },
    ];
    expect(
      sanitizeEntries([
        good[1],
        null,
        3,
        { id: A, name: 'Majors', color: 'red' },
        { id: A, name: 'twice' },
        { id: B, name: ' ' },
        { id: '__proto__', name: 'x' },
        { id: 'bad symbol!', in: A },
        { id: eth, in: '__proto__' },
        { id: btc, name: 'not a folder' },
      ]),
    ).toEqual(good);
    expect(sanitizeEntries('x')).toEqual([]);
    const id = newFolderId();
    expect(sanitizeEntries([{ id, name: 'x' }])).toHaveLength(1);
    expect([...folderEmoji()].length).toBe(40);
  });
});
/** A long name is not cut in the middle of a character. */
function folderEmoji(): string {
  const w = addFolder({ watchlist: [], watchFolders: [] }, A, '🚀'.repeat(60));
  const e = sanitizeEntries(w.watchFolders)[0];
  return e && isFolder(e) ? e.name : '';
}
