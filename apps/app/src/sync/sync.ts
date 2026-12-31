import type { PlanInfo } from '../cloud/plan';
import { useSyncExternalStore } from 'react';
import { isTauri } from '../data/tauri';
import { keysWith, readJson, removeKey, writeJson } from '../lib/storage';
import type { AuthSession, AuthState } from '../market/auth';
import type { Drawing } from '@openwick/chart';
import { backups, backUp, clearDevice, keepPaper, restoreBackup, type Backup } from './backup';
import { claim, Switched, SyncApi, type SyncDevice, type SyncInfo } from './api';
import { canCompress, decompress } from './codec';
import {
  Busy,
  Engine,
  Refused,
  StorageFull,
  KEPT_FOR,
  type Decision,
  type Host,
  type KeptEntry,
  type Losses,
  type Main,
  type OlderEntry,
  type SetupEntry,
} from './engine';
import { nameFrom, same } from './json';
import { marketName } from '../state/oldNames';
import { DRAWINGS_PREFIX } from '../state/workspace';
import { FLAG_KEY, NO_NOTES, notes } from './notes';
import {
  isUnusedPaper,
  parsePaper,
  readDrawings,
  readSetup,
  type Kept,
  type PaperAccount,
  type Setup,
} from './records';
import { idbStore } from './store';

/** Account sync in this window: when it runs, and what the user sees of it. */
const WANTED_KEY = 'openwick.sync.wanted';
const AFTER_EDIT = 3_000;
/** Scripts and projects are larger, and people type in them for a long time. */
const AFTER_TYPING = 10_000;
const EVERY = 5 * 60_000;
const INFO_AGE = 60 * 60_000;
/** News of another device can be this old before a paper order. */
const FRESH = 30_000;

interface Flag {
  on: boolean;
  user: string;
  email: string;
  base: string;
  /** Session that joined. If the same session is not known any more, another copy of this app took its place. */
  sid: string;
}

export interface SyncView {
  /**
   * `hidden`: nothing to offer (signed out, or the platform has no sync). `ask`: the data here belongs to another account.
   * `plan`: needs a subscription. `allow`: has to be allowed (again) by signing in.
   */
  state: 'hidden' | 'off' | 'plan' | 'ask' | 'allow' | 'on';
  working: boolean;
  /** Something was changed here and is not saved in the account yet. */
  pending: boolean;
  /** Waiting for the sign-in in the browser. */
  browser: boolean;
  /** What is in the way, in words for the user. */
  note: string | null;
  last: number | null;
  /** The account the data on this device was synced with. */
  owner: string | null;
  /** The account that is signed in. */
  email: string;
  /** Other devices deleted this much: also here? */
  ask: Losses | null;
  level: SyncInfo['level'];
  /** `null`: not known (yet), or there are no plans here. */
  plan: PlanInfo | null;
  copy: boolean;
  devices: (SyncDevice & { setup: Setup | null })[];
  /** The device that runs the paper account, if it is another one. */
  paperOn: string | null;
}
const HIDDEN: SyncView = {
  state: 'hidden',
  working: false,
  pending: false,
  browser: false,
  note: null,
  last: null,
  owner: null,
  email: '',
  ask: null,
  level: 'none',
  plan: null,
  copy: false,
  devices: [],
  paperOn: null,
};

function deviceName(): string {
  const ua = navigator.userAgent;
  const name = /Android/.test(ua)
    ? 'Android phone'
    : /iPhone|iPad/.test(ua)
      ? 'iPhone'
      : /Windows/.test(ua)
        ? 'Windows PC'
        : /Mac/.test(ua)
          ? 'Mac'
          : 'Linux PC';
  return isTauri() ? name : `${name}, browser`;
}
const newId = () => crypto.randomUUID().replace(/-/g, '');

export class SyncController {
  private view: SyncView = HIDDEN;
  private readonly listeners = new Set<() => void>();
  private info: SyncInfo | null = null;
  private infoAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private due = Infinity;
  private running = false;
  private again = false;
  /** Something waits until the user stops typing. */
  private later = false;
  private failures = 0;
  /** The server wants a break. Nothing is asked before. */
  private pausedUntil = 0;
  private stopped = false;
  private readonly api: SyncApi;
  private readonly offs: (() => void)[] = [];
  private user: AuthState['user'] = null;
  /** The token has the permission to sync. */
  private allowed = false;
  private decision: Decision | undefined;
  /** Waiting for the user to say what happens with the data of the other account. */
  private choosing = false;
  /** Counts the changes on this device. */
  private edits = 0;
  /** When the server was last asked for news. */
  private pulledAt = 0;
  /** Counts how often sync replaced the paper account here. */
  private swaps = 0;
  private paperNewer = false;
  /** The device whose name was asked for. */
  private named: string | null = null;
  private readonly startedAt = Date.now();
  /** Sync was wanted, but there is no plan yet: maybe one is chosen on the website now. */
  private setUp = false;

  constructor(
    private readonly session: AuthSession,
    base: string,
    private readonly host: Host,
  ) {
    this.api = new SyncApi(base, session);
  }

  start(): void {
    this.stopped = false;
    const onAuth = () => void this.account();
    this.offs.push(this.session.onChange(onAuth));
    this.offs.push(
      notes.onChange((what) => {
        if (what === 'setup') return this.plan(60_000);
        if (what === 'workspace' && this.info && !this.info.kinds.includes('script')) return;
        this.edits++;
        if (this.on) this.show({ pending: true });
        this.plan(what === 'workspace' ? AFTER_TYPING : AFTER_EDIT);
      }),
    );
    const front = () => (document.hidden ? this.on && void this.run(true) : this.plan(500));
    const online = () => this.plan(500);
    document.addEventListener('visibilitychange', front);
    window.addEventListener('online', online);
    const back = () => {
      if (Date.now() - this.pulledAt > FRESH) this.plan(0);
      void this.back();
    };
    window.addEventListener('focus', back);
    this.offs.push(() => window.removeEventListener('focus', back));
    this.offs.push(() => document.removeEventListener('visibilitychange', front));
    this.offs.push(() => window.removeEventListener('online', online));
    onAuth();
  }
  stop(): void {
    this.stopped = true;
    this.offs.splice(0).forEach((f) => f());
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.due = Infinity;
  }

  // ---- view
  get = () => this.view;
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  private show(patch: Partial<SyncView>): void {
    if (this.stopped) return;
    this.view = { ...this.view, ...patch, paperOn: this.paperAway() };
    this.listeners.forEach((l) => l());
  }

  private get flag(): Flag | null {
    return readJson<Flag>(FLAG_KEY);
  }
  private setFlag(f: Flag): void {
    writeJson(FLAG_KEY, f);
  }
  /** Turned on here, for the account that is signed in. */
  private get on(): boolean {
    const f = this.flag;
    return !!f?.on && f.user === this.user?.id && f.base === this.api.base;
  }

  /** Requests for the account that is signed in now. */
  private get mine(): SyncApi {
    return this.api.as(this.user?.id ?? '');
  }
  /** One window at a time. */
  private locked<T>(work: () => Promise<T>): Promise<T> {
    const { locks } = navigator as Navigator & { locks?: LockManager };
    return locks ? (locks.request('openwick-sync', work) as Promise<T>) : work();
  }

  private async account(): Promise<void> {
    const { status, user, via } = this.session.current();
    if (status === 'refreshing') return;
    const now = status === 'signed-in' && (via === 'oauth' || via === 'device') ? user : null;
    if (now?.id === this.user?.id) return;
    // Signed out: the paper account of this device is its own again.
    if (this.user && !now && status === 'signed-out') this.ownPaper();
    this.user = now;
    this.setUp = false;
    this.pausedUntil = 0;
    this.info = null;
    this.decision = undefined;
    this.choosing = false;
    this.ask(null);
    if (!now || !canCompress()) return this.show(HIDDEN);
    await this.look();
    if (this.user?.id !== now.id) return;
    const wanted = readJson(WANTED_KEY) as { at?: number; user?: string } | null;
    removeKey(WANTED_KEY);
    // The sign-in restarted the app (phones) or this page. Without the permission it was cancelled: do not ask again.
    const mine = wanted?.user === now.id && Date.now() - (wanted.at ?? 0) < 10 * 60_000;
    if (mine && this.allowed) await this.turnOn();
    else if (this.on) this.plan(0);
  }

  /** Back from another window, maybe from choosing a plan on the website. */
  private async back(): Promise<void> {
    const { state, level } = this.view;
    // From Plus to Pro as well: then there is more to sync.
    const old = level === 'none' || (level === 'chart' && Date.now() - this.infoAt > FRESH);
    if (state === 'on' && old) {
      this.infoAt = 0;
      return this.plan(0);
    }
    if (!this.setUp || this.view.state !== 'plan' || this.view.working) return;
    const me = this.user?.id;
    await this.look();
    if (this.info && this.info.level !== 'none') await this.turnOn(undefined, me);
  }
  /** The user does not want to wait for the next round. */
  now(): void {
    if (this.pausedUntil > Date.now()) return;
    this.show({ pending: true, note: null });
    this.infoAt = 0;
    this.failures = 0;
    this.plan(0);
  }

  /** Asks the server what this account can do, and shows it. */
  async look(): Promise<void> {
    const id = this.user?.id;
    if (!id) return;
    try {
      const info = await this.mine.info();
      if (this.user?.id !== id) return;
      if (this.info && !same(this.info.kinds, info.kinds)) this.plan(0);
      this.info = info;
      this.infoAt = Date.now();
      this.allowed = true;
      await this.present();
    } catch (e) {
      if (this.user?.id !== id) return;
      this.allowed = false;
      if (e instanceof Refused && e.code === 'insufficient_scope') {
        const plan = await this.mine.plan().catch(() => this.view.plan);
        if (this.user?.id === id)
          this.show({ state: this.on ? 'allow' : 'off', copy: false, plan });
      } else if (e instanceof Refused && e.status === 404 && !this.on) this.show(HIDDEN);
      else if (this.on) this.fail(e);
    }
  }
  private async present(): Promise<void> {
    const i = this.info;
    if (!i) return;
    const f = this.flag;
    const data = this.on ? await idbStore.load().catch(() => new Map<string, unknown>()) : null;
    const devices = (i.devices ?? []).map((d) => ({
      ...d,
      setup: d.current
        ? null
        : readSetup((data?.get(`s/${d.id}`) as SetupEntry | undefined)?.raw ?? null),
    }));
    this.show({
      state: this.on ? 'on' : i.level === 'none' && !i.on ? 'plan' : this.choosing ? 'ask' : 'off',
      owner: f?.email ?? null,
      email: this.user?.email ?? '',
      level: i.level,
      plan: { plan: i.plan, trial: i.trial, trial_ends: i.trial_ends },
      copy: i.on,
      devices,
      ...(this.on && i.level === 'none' ? { note: planNote(i) } : {}),
    });
  }

  // ---- on and off
  /** `other`: the data here was synced with another account. Add it to this one, or use this account's instead (a backup stays)? */
  async turnOn(choice?: 'add' | 'replace', who = this.user?.id): Promise<void> {
    if (!this.user || this.user.id !== who) return;
    const me = this.user.id;
    // Somebody else may sign in while this waits. It is not their decision.
    const still = () => {
      if (this.user?.id !== me) throw new Switched();
    };
    this.show({ working: true, note: null });
    try {
      try {
        this.info = await this.mine.info();
      } catch (e) {
        if (!(e instanceof Refused) || e.code !== 'insufficient_scope') throw e;
        writeJson(WANTED_KEY, { at: Date.now(), user: me });
        this.show({ browser: true });
        try {
          // Without an answer the page is leaving, and then reads the wish again.
          if (!(await this.session.allow('sync'))) return;
        } catch (x) {
          removeKey(WANTED_KEY);
          throw x;
        } finally {
          this.show({ browser: false });
        }
        removeKey(WANTED_KEY);
        this.user = this.session.current().user;
        if (this.user?.id !== me) return void (await this.look());
        this.info = await this.mine.info();
      }
      still();
      this.infoAt = Date.now();
      const f = this.flag;
      this.setUp = this.info.level === 'none' && !this.info.on;
      if (this.setUp) return void (await this.present());
      const other = !!f && (f.user !== me || f.base !== this.api.base);
      this.choosing = other && !choice;
      if (this.choosing) return void (await this.present());
      // Not while a window of the app is syncing.
      await this.locked(async () => {
        still();
        await this.join(true, other, false, other && choice === 'replace');
      });
      still();
      this.info = await this.mine.info(); // now with the devices
      await this.present();
      this.plan(0);
    } catch (e) {
      if (e instanceof Switched) void this.look();
      else this.show({ note: message(e) });
    } finally {
      this.show({ working: false });
    }
  }

  private async join(
    create: boolean,
    reset: boolean,
    freshDevice = false,
    replace = false,
  ): Promise<void> {
    const { user, flag } = this;
    // Only the user connects the data of this device with another account.
    if (!user || (!create && (!flag?.on || flag.user !== user.id))) throw new Switched();
    const api = this.mine;
    const still = () => {
      if (this.user?.id !== user.id) throw new Switched();
    };
    const data = await idbStore.load();
    const old = reset ? undefined : (data.get('main') as Main | undefined);
    const wanted = (!freshDevice && old?.device) || newId();
    const name = deviceName();
    const { generation, device } = await api.join(wanted, name, create);
    still();
    // Before anything of this device can change.
    if (old?.generation !== generation) {
      if (this.host.busy()) throw new Busy();
      await backUp(idbStore, this.host, replace ? 'account' : 'sync', flag?.email ?? '');
      still();
    }
    const changes = new Map<string, unknown>();
    // Another cloud copy: compare everything again. What was deleted here is in the notes and stays deleted.
    if (old?.generation !== generation)
      for (const k of data.keys())
        if (reset ? /^[rsko]\//.test(k) : /^[rs]\//.test(k)) changes.set(k, undefined);
    const mine = old?.generation === generation ? old : undefined;
    const known = notes.get();
    changes.set('main', {
      since: 0,
      handled: '',
      sending: null,
      setupAt: 0,
      mark: known?.mark ?? 0,
      ...mine,
      user: user.id,
      email: user.email ?? '',
      device,
      deviceName: name,
      generation,
      kinds: this.info?.kinds ?? mine?.kinds ?? [],
    } satisfies Main);
    // If this is interrupted, the flag still names the other account: nothing is mixed, and the backup is there.
    if (replace) {
      // Scripts and projects only if they belong to one of the two accounts, not if they were never synced.
      const synced = [...data.keys()].some((k) => /^r\/(script|installed|project)\//.test(k));
      await clearDevice(this.host, notes, synced || !!this.info?.kinds.includes('script'));
    } else if (
      (!known || reset) &&
      !notes.set({ ...NO_NOTES, mark: known?.mark ?? 0, far: known?.far ?? [] })
    )
      throw new StorageFull();
    await idbStore.save(changes);
    this.setFlag({
      on: true,
      user: user.id,
      email: user.email ?? '',
      base: this.api.base,
      sid: claim(this.session.currentToken(), 'sid'),
    });
  }

  /** The user does not want to finish signing in. */
  cancel(): void {
    removeKey(WANTED_KEY);
    this.session.cancel();
  }

  turnOff(): void {
    const f = this.flag;
    if (f) this.setFlag({ ...f, on: false });
    this.ownPaper();
    this.choosing = false;
    this.ask(null);
    this.show({ note: null, last: null, pending: false });
    void this.present();
  }
  async startTrial(): Promise<void> {
    const me = this.user?.id;
    this.show({ working: true, note: null });
    try {
      await this.mine.trial();
      await this.turnOn(undefined, me);
    } catch (e) {
      if (this.user?.id === me) this.show({ note: message(e) });
      void this.look();
    } finally {
      this.show({ working: false });
    }
  }
  /** Throws if it did not work. */
  async rename(device: string, name: string): Promise<void> {
    await this.mine.rename(device, name);
    await this.look();
    this.plan(0);
  }
  sendDeleteCode = () => this.mine.deleteCode();
  async deleteCopy(code: string): Promise<void> {
    await this.mine.deleteCopy(code);
    this.turnOff();
    this.info = null;
    await this.look();
  }

  // ---- when other devices deleted a lot
  private ask(l: Losses | null): void {
    const before = this.view.ask;
    if (same(before, l)) return;
    this.show({ ask: l });
    this.host.ask?.(l);
  }
  decide(keep: boolean): void {
    if (!this.view.ask) return;
    this.decision = { losses: this.view.ask, keep };
    this.plan(0);
  }

  // ---- backups on this device
  /** Not those of somebody else who used this device. */
  backups = async (): Promise<Backup[]> =>
    (await backups(idbStore)).filter((b) => !b.owner || b.owner === this.user?.email);
  async restoreBackup(id: string): Promise<void> {
    if (!(await this.backups()).some((b) => b.id === id))
      throw new Error('This backup is not there any more.');
    await restoreBackup(idbStore, this.host, notes, id, this.flag?.email ?? '');
    this.plan(0);
  }

  // ---- older versions of the drawings of a market, and what other devices replaced here
  async versions(
    market: string,
  ): Promise<
    { id: string; at: number; device: string; kept?: Kept; rev?: number; replaced?: boolean }[]
  > {
    const data = await idbStore.load();
    const main = data.get('main') as Main | undefined;
    if (!main) return [];
    const names = new Map(this.info?.devices?.map((d) => [d.id, d.name]));
    const { items } = await this.mine.versions(main.generation, market);
    const kept = [...data]
      .filter(([k]) => k.startsWith('k/'))
      .map(([k, v]) => ({ id: k, ...(v as KeptEntry) }))
      .filter((k) => !('market' in k.kept) || marketName(k.kept.market) === market);
    return [
      ...items.map((i) => ({
        id: `v${i.rev}`,
        rev: i.rev,
        at: i.at,
        device: names.get(i.device) ?? 'Removed device',
      })),
      ...kept.map((k) => ({ id: k.id, at: k.at, device: '', kept: k.kept })),
      ...[...data]
        .filter(([k, v]) => k.startsWith('o/') && (v as OlderEntry).at > Date.now() - KEPT_FOR)
        .map(([id, v]) => {
          const { at, kept } = v as OlderEntry;
          return { id, at, device: '', kept, replaced: true };
        }),
    ].sort((a, b) => b.at - a.at);
  }
  /** Before an older version is restored: what is there now can be brought back for 30 days. */
  async keep(market: string, items: Drawing[]): Promise<void> {
    if (!items.length) return;
    const kept: Kept = {
      kind: 'drawings',
      market,
      items: JSON.parse(JSON.stringify(items)) as Drawing[],
    };
    const entry: KeptEntry = { kept, at: Date.now(), rev: 0 };
    await idbStore.save(new Map([[`k/${nameFrom(kept, entry.at)}`, entry]]));
  }
  async version(market: string, rev: number): Promise<Drawing[]> {
    const main = (await idbStore.load()).get('main') as Main;
    const doc = readDrawings(
      await decompress(await this.mine.version(main.generation, market, rev)),
    );
    if (!doc) throw new Error('This version was made by a newer app. Please update Openwick.');
    return doc.items;
  }

  // ---- running
  /** Runs in `ms`, or earlier if something else is planned before. */
  plan(ms: number): void {
    if (this.stopped || !this.on) return;
    // Some seconds after the break, not all devices at once.
    if (this.pausedUntil > Date.now())
      ms = Math.max(ms, this.pausedUntil - Date.now() + 5_000 + Math.random() * 60_000);
    const at = Date.now() + ms;
    if (this.timer && this.due <= at) return;
    if (this.timer) clearTimeout(this.timer);
    this.due = at;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.due = Infinity;
      void this.run();
    }, ms);
  }

  async run(setupNow = false): Promise<void> {
    if (this.running) {
      this.again = true;
      return;
    }
    if (!this.on || this.stopped || this.pausedUntil > Date.now()) return;
    this.running = true;
    let next = EVERY;
    const edits = this.edits;
    let done = false;
    try {
      const locks = (navigator as Navigator & { locks?: LockManager }).locks;
      const work = async () => {
        await this.round(setupNow);
        done = true;
      };
      // Another window of the app may sync already; this one tries again later.
      if (locks)
        await locks.request('openwick-sync', { ifAvailable: true }, (l) =>
          l ? work() : undefined,
        );
      else await work();
      this.failures = 0;
      if (!done && this.view.pending) next = AFTER_EDIT;
    } catch (e) {
      next = await this.trouble(e);
    } finally {
      this.running = false;
      this.show({ working: false, ...(done && edits === this.edits ? { pending: false } : {}) });
    }
    if (this.again) [this.again, next] = [false, Math.min(next, AFTER_EDIT)];
    if (this.later) next = Math.min(next, AFTER_TYPING);
    this.plan(next);
  }

  private async round(setupNow: boolean, claim = false): Promise<void> {
    const { user } = this;
    if (!user || !this.on) throw new Switched();
    const api = this.mine;
    // After every wait: is it still the same person, with sync on? An answer for somebody else is not used.
    const still = <T>(x: T): T => {
      if (this.user?.id !== user.id || !this.on || this.stopped) throw new Switched();
      return x;
    };
    this.show({ working: true });
    if (!this.info || Date.now() - this.infoAt > INFO_AGE) {
      this.info = still(await api.info());
      this.infoAt = Date.now();
    }
    if (this.info.on && this.info.joined === false) throw new Refused(409, 'sync_join');
    const data = still(await idbStore.load());
    const main = data.get('main') as Main | undefined;
    if (!main || main.user !== user.id) {
      // The sync state is gone (cleared by the system): start again, nothing here is lost.
      await this.join(false, false);
      this.info = still(await api.info());
    } else if (main.kinds.join() !== this.info.kinds.join() && this.info.kinds.length)
      await idbStore.save(new Map([['main', { ...main, kinds: this.info.kinds }]]));
    // The name in the account: changed by the user, or with a number because another device has the same.
    const name = this.info.devices?.find((d) => d.current)?.name;
    const saved = (await idbStore.load()).get('main') as Main;
    if (name && saved.deviceName !== name)
      await idbStore.save(new Map([['main', { ...saved, deviceName: name }]]));
    still(null);
    const out = await new Engine(idbStore, api, this.host, notes).run({
      send: this.info.level !== 'none',
      setupNow,
      claim,
      ...(this.decision ? { decision: this.decision } : {}),
    });
    this.pulledAt = Date.now();
    this.later = out.later;
    if (out.paper) this.swaps++;
    still(null);
    this.paperNewer = out.paperNewer;
    // A device that joined since the list was read: ask for its name, once.
    const runs = notes.get()?.paper.away ?? null;
    if (runs && runs !== this.named && !this.info.devices?.some((d) => d.id === runs)) {
      this.named = runs;
      this.info = still(await api.info());
    }
    this.decision = undefined;
    this.ask(out.ask);
    const note =
      this.info.level === 'none'
        ? planNote(this.info)
        : out.full
          ? 'Your account is full. New changes stay on this device.'
          : out.tooBig.length
            ? `Too large to sync: ${out.tooBig.slice(0, 3).join(', ')}.`
            : out.odd.length
              ? `Some drawings cannot be synced: ${out.odd.slice(0, 3).join(', ')}.`
              : out.held
                ? 'Something was made with a newer version. Please update Openwick.'
                : out.lost
                  ? 'A part of the cloud copy is damaged. Open Openwick on your other devices to repair it.'
                  : out.many.length
                    ? `There is no room on this device for all your ${out.many.map((k) => ROOM[k]).join(' and ')}.`
                    : null;
    this.show({ note: note ?? (out.ask ? 'Waiting for your answer.' : null), last: Date.now() });
    await this.present();
  }

  // ---- paper trading: one device runs the account
  private ownPaper(): void {
    const n = notes.get();
    if (!n?.paper.away) return;
    notes.set({ ...n, paper: { ...n.paper, away: null } });
    this.host.paperMoved?.();
    this.show({});
  }
  /** Prices fill nothing before the first round after a start: another device may have taken over. */
  paperWaits = (): boolean =>
    !!this.flag?.on && !this.pulledAt && Date.now() - this.startedAt < 10_000;
  deviceName = (id: string): string =>
    this.info?.devices?.find((d) => d.id === id)?.name ?? 'another device';
  /** The name of the device that runs it, if it is another one. */
  paperAway(): string | null {
    const away = this.flag?.on ? notes.get()?.paper.away : null;
    return away ? this.deviceName(away) : null;
  }
  /** Before the user trades here. Afterwards this device runs the account, or it throws. `look`: no order follows. */
  async paperTurn(look = false): Promise<void> {
    if (!this.flag?.on || !notes.get()) return;
    const away = () => !!notes.get()?.paper.away;
    if (!this.on) {
      const { user, status } = this.session.current();
      if (away() && !user && status !== 'signed-out') throw new Error(NOT_NOW);
      return this.ownPaper();
    }
    if (!away() && Date.now() - this.pulledAt < FRESH) return;
    const before = this.swaps;
    if (!away()) {
      // Another device may have taken over. Without an answer this one goes on.
      const wait = new Promise((r) => setTimeout(r, 2_500));
      await Promise.race([this.roundNow(false).catch(() => undefined), wait]);
    }
    if (away()) {
      try {
        await this.roundNow(true).catch(async (e: unknown) => {
          // The plan ended, or the cloud copy is gone: after that this device may have its own account again.
          if (!(e instanceof Refused)) throw e;
          await this.trouble(e);
          if (away()) await this.roundNow(true);
        });
      } catch (e) {
        throw new Error(e instanceof Refused && e.status < 500 ? message(e) : NOT_NOW, {
          cause: e,
        });
      }
      if (away() && this.paperNewer)
        throw new Error('Your paper account was used with a newer app. Please update Openwick.');
      if (away()) throw new Error('Another device took over at the same time. Please try again.');
    }
    if (!look && before !== this.swaps)
      throw new Error('The paper account was updated. Please check it and try again.');
  }
  /** A round that waits for its turn. */
  private async roundNow(claim: boolean): Promise<void> {
    while (this.running) await new Promise((r) => setTimeout(r, 50));
    this.running = true;
    try {
      await this.locked(() => this.round(false, claim));
    } finally {
      this.running = false;
      this.show({ working: false });
      this.plan(this.again ? AFTER_EDIT : this.later ? AFTER_TYPING : EVERY);
      this.again = false;
    }
  }
  /** Goes on with an older paper account. The one that is here now can be brought back for 30 days. */
  async usePaper(account: PaperAccount): Promise<void> {
    if (!(await this.host.checkPaper(account)))
      throw new Error('This account was made by a newer app. Please update Openwick.');
    await this.paperTurn(true);
    for (;;) {
      const raw = this.host.readPaper();
      const now = parsePaper(raw);
      if (now && !isUnusedPaper(now)) await keepPaper(idbStore, now);
      const done = await this.host.swapPaper(raw, JSON.stringify(account));
      if (done === 'full') throw new StorageFull();
      if (done === 'done') return notes.paper(true);
    }
  }

  /** What to do about it, and when to try again. */
  private async trouble(e: unknown): Promise<number> {
    if (e instanceof Busy) return 1_500;
    if (e instanceof Switched) return EVERY;
    if (e instanceof Refused) {
      if (e.until) {
        this.pausedUntil = e.until;
        this.fail(e);
        return EVERY;
      }
      if (e.code === 'sync_replaced') {
        this.turnOff();
        this.info = null;
        await this.look();
        this.show({ note: 'The cloud copy was deleted. Everything on this device is still here.' });
        return EVERY;
      }
      if (e.code === 'sync_join') {
        try {
          // The same session was replaced: this app was copied to another phone. Both go on as separate devices.
          const copied = this.flag?.sid === claim(this.session.currentToken(), 'sid');
          await this.locked(() => this.join(false, false, copied));
          this.info = null;
          return 0;
        } catch (x) {
          if (x instanceof Refused && x.code === 'sync_replaced') return this.trouble(x);
          this.fail(x);
        }
      }
      if (e.code === 'plan_needed') {
        this.info = null;
        return this.failures++ ? EVERY : 0;
      }
      if (e.code === 'insufficient_scope') {
        this.show({ state: 'allow' });
        return EVERY;
      }
      if (e.status === 404) {
        this.fail(e);
        return 60 * 60_000;
      }
    }
    this.fail(e);
    return Math.min(EVERY, 15_000 * 2 ** this.failures++);
  }
  private fail(e: unknown): void {
    this.show({ state: 'on', note: message(e) });
  }
}

const ROOM = {
  layout: 'layouts',
  script: 'scripts',
  installed: 'installed scripts',
  project: 'Studio projects',
};
const NOT_NOW =
  'Paper trading runs on another device. You need a connection to Openwick to trade here.';

function planNote(i: SyncInfo): string {
  const end = i.delete_at
    ? ` The cloud copy will be deleted on ${new Date(i.delete_at).toLocaleDateString([], { dateStyle: 'long' })}.`
    : '';
  return `Your plan has ended. Changes stay on this device.${end}`;
}

function message(e: unknown): string {
  if (e instanceof Busy) return 'Finish the drawing first, then try again.';
  if (e instanceof StorageFull || (e instanceof DOMException && e.name === 'QuotaExceededError'))
    return 'There is no room left on this device.';
  if (e instanceof Switched) return 'Another account is signed in now. Please try again.';
  if (e instanceof Refused && e.until) {
    const at = new Date(e.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return `Sync takes a break and goes on at ${at}. Your changes are saved on this device.`;
  }
  if (e instanceof Refused && e.code === 'plan_needed')
    return 'Sync needs Cloud Plus or Cloud Pro.';
  if (e instanceof Refused && e.status === 401) return 'Sign in to continue syncing.';
  if (e instanceof Refused && e.status < 500 && e.message !== e.code) return e.message;
  if (
    e instanceof Refused ||
    e instanceof TypeError ||
    (e instanceof DOMException && e.name === 'TimeoutError')
  )
    return 'Openwick is not reachable. Your changes are saved on this device.';
  return e instanceof Error && e.message
    ? e.message
    : 'Sync did not work. It tries again by itself.';
}

export const marketsWithDrawings = (): string[] =>
  keysWith(DRAWINGS_PREFIX).map((k) => k.slice(DRAWINGS_PREFIX.length));

const none = () => () => undefined;
const hidden = () => HIDDEN;
export function useSyncView(c: SyncController | null): SyncView {
  return useSyncExternalStore(c?.subscribe ?? none, c?.get ?? hidden);
}
