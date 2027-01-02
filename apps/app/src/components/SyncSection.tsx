import { useEffect, useState, type ReactNode } from 'react';
import { isTauri } from '../data/tauri';
import { removeAll } from '../lib/removeAll';
import { DEFAULT_SITE_URL } from '../market';
import type { User } from '../market/types';
import { howMany, type SyncUi } from '../state/useSync';
import type { Backup } from '../sync/backup';
import type { Kept } from '../sync/records';
import type { CloudStatus } from '../cloud/status';
import { Icon } from './icons';
import { CloudCard, CloudIcon, PlanCard, SetText } from './Cloud';
import { Avatar } from './Avatar';

const when = (ms: number) =>
  new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const text = (e: unknown) => (e instanceof Error && e.message ? e.message : 'That did not work.');

/** Settings → Account: who is signed in, how sync is doing, the devices, and what can be brought back or deleted. */
export function AccountSettings({
  user,
  picture,
  status,
  offline,
  sync,
  siteUrl,
  platformUrl,
  onSignIn,
  onSignOut,
  onRemove,
  onDone,
}: {
  user: User | null;
  picture?: string;
  status: CloudStatus | null;
  /** Openwick could not be reached at the start. It is tried again by itself. */
  offline: boolean;
  sync: SyncUi;
  siteUrl: string;
  /** Shown if it is not openwick.io. */
  platformUrl: string;
  onSignIn(): void;
  onSignOut(): void;
  /** Ends the session, before everything is removed from this browser. */
  onRemove(): Promise<unknown>;
  onDone(): void;
}) {
  if (!user && offline)
    return (
      <CloudCard
        status={{ kind: 'problem', text: 'Offline' }}
        line="Openwick is not reachable. You are signed in again by itself when it is."
        testId="account-offline"
      />
    );
  if (!user)
    return (
      <>
        <div className="set-card">
          <div className="set-row">
            <CloudIcon kind="off" size={26} />
            <span className="set-text">
              <b>Not signed in</b>
              <small>
                With an account you can use the marketplace. Syncing your charts between devices is
                a paid cloud service. The app itself is free and works without an account.
              </small>
            </span>
            <button type="button" className="btn primary" onClick={onSignIn}>
              Sign in
            </button>
          </div>
        </div>
        <RemoveAll signOut={onRemove} />
      </>
    );
  return (
    <>
      <div className="set-card">
        <div className="set-row">
          <Avatar name={user.display_name} picture={picture} />
          <span className="set-text">
            <b>{user.display_name}</b>
            <small>{user.email}</small>
            {platformUrl !== DEFAULT_SITE_URL && <small>{platformUrl}</small>}
          </span>
          <span className="set-actions">
            <a className="btn" href={`${siteUrl}/account`} target="_blank" rel="noreferrer">
              Manage <Icon name="external" size={14} />
            </a>
            <button type="button" className="btn" onClick={onSignOut}>
              Sign out
            </button>
          </span>
        </div>
      </div>
      {sync.view.plan && (
        <>
          <h4>Plan</h4>
          <PlanCard plan={sync.view.plan} siteUrl={siteUrl} />
        </>
      )}
      <SyncSection sync={sync} status={status} onDone={onDone} />
      <RemoveAll signOut={onRemove} copy={sync.view.state === 'on'} />
    </>
  );
}

function SyncSection({
  sync,
  status,
  onDone,
}: {
  sync: SyncUi;
  status: CloudStatus | null;
  onDone(): void;
}) {
  const { view: v, controller: c } = sync;
  const [open, setOpen] = useState<'versions' | 'delete' | 'backups' | null>(null);
  const [saved, setSaved] = useState<Backup[]>([]);
  // Devices may have been added meanwhile, or a plan chosen on the website (in `plan` the controller looks by itself).
  const looks = v.state !== 'plan';
  useEffect(() => {
    void c?.look();
    if (!c || !looks) return;
    const look = () => void c.look();
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, [c, looks]);
  useEffect(() => {
    let live = true;
    c?.backups().then(
      (l) => live && setSaved(l),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [c, v.state, v.email]);
  if (!c || !status) return null;
  const on = v.state === 'on';
  const line = v.browser
    ? 'Finish signing in in your browser, then come back here.'
    : v.state === 'plan' && !v.note && v.plan
      ? v.plan.trial
        ? `Free for ${v.plan.trial} days with Cloud Pro, no card needed. After that it needs a plan.`
        : 'Sync needs Cloud Plus or Cloud Pro.'
      : v.state === 'ask'
        ? `The charts here were synced with ${v.owner}. A backup stays on this device.`
        : (v.note ??
          (on && v.last
            ? `Last synced ${when(v.last)}`
            : `Drawings, layouts, watchlist${v.level === 'workspace' ? ', paper trading, scripts and Studio projects' : ' and paper trading'} on all your devices.`));
  const button = v.browser ? (
    <button type="button" className="btn" onClick={() => c.cancel()}>
      Cancel
    </button>
  ) : v.state === 'ask' || v.ask ? null : v.state === 'plan' ? (
    <span className="set-actions">
      {!!v.plan?.trial && (
        <button
          type="button"
          className="btn primary"
          disabled={v.working}
          onClick={() => void c.startTrial()}
          data-testid="sync-trial"
        >
          Try it free
        </button>
      )}
    </span>
  ) : on && v.level === 'none' && v.note ? null : on ? (
    <button
      type="button"
      className="btn"
      disabled={status.kind === 'busy'}
      onClick={() => c.now()}
      data-testid="sync-now"
    >
      {status.kind === 'problem' ? 'Try again' : 'Sync now'}
    </button>
  ) : (
    <span className="set-actions">
      <button
        type="button"
        className="btn primary"
        disabled={v.working}
        onClick={() => void c.turnOn()}
        data-testid="sync-on"
      >
        {v.state === 'allow' ? 'Sign in' : 'Turn on sync'}
      </button>
    </span>
  );
  const toggle = (what: NonNullable<typeof open>, label: string) => (
    <button
      type="button"
      className="btn"
      aria-expanded={open === what}
      onClick={() => setOpen(open === what ? null : what)}
      data-testid={`sync-${what}`}
    >
      {open === what ? 'Close' : label}
    </button>
  );
  const mine = on || v.state === 'allow';
  return (
    <div className="sync-section" data-testid="sync">
      <h4>Sync</h4>
      <CloudCard status={status} line={line} button={button} testId="sync-status">
        {v.state === 'ask' && (
          <div className="set-row">
            <button type="button" className="btn" onClick={() => void c.turnOn('replace')}>
              {v.copy ? `Use the charts of ${v.email}` : 'Start empty'}
            </button>
            <button type="button" className="btn" onClick={() => void c.turnOn('add')}>
              Add these to {v.email}
            </button>
          </div>
        )}
        {v.ask && (
          <div className="set-row" data-testid="sync-ask">
            <span className="set-text">
              Another device deleted {howMany(v.ask)}. Delete them here too?
            </span>
            <button
              type="button"
              className="btn danger"
              disabled={v.working}
              onClick={() => c.decide(false)}
            >
              Delete here too
            </button>
            <button
              type="button"
              className="btn"
              disabled={v.working}
              onClick={() => c.decide(true)}
            >
              Keep them
            </button>
          </div>
        )}
      </CloudCard>
      <p className="fine">Exchange keys never leave this device.</p>

      {on && v.devices.length > 0 && (
        <>
          <h4>Devices</h4>
          <ul className="set-card">
            {v.devices.map((d) => (
              <li key={d.id} className="set-row">
                <DeviceName name={d.name} save={(name) => c.rename(d.id, name)}>
                  {d.current ? 'This device' : `Last seen ${when(d.last_seen)}`}
                </DeviceName>
                {d.setup && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      sync.openSetup(d.setup!, d.name);
                      onDone();
                    }}
                  >
                    Open its charts
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {(mine || saved.length > 0) && (
        <>
          <h4>Restore and delete</h4>
          <div className="set-card">
            {on && (
              <Item
                title="Older versions"
                text={`${sync.market}${v.level === 'workspace' ? ', layouts and scripts' : ' and layouts'}. Kept for 30 days.`}
              >
                {toggle('versions', 'Show')}
              </Item>
            )}
            {open === 'versions' && on && <Versions sync={sync} onDone={onDone} />}
            {saved.length > 0 && (
              <Item title="Backups" text="On this device only">
                {toggle('backups', 'Show')}
              </Item>
            )}
            {open === 'backups' && <Backups sync={sync} list={saved} onDone={onDone} />}
            {mine && (
              <Item title="Turn off sync" text="On this device. Nothing is deleted.">
                <button
                  type="button"
                  className="btn"
                  onClick={() => c.turnOff()}
                  data-testid="sync-off"
                >
                  Turn off
                </button>
              </Item>
            )}
            {on && (
              <Item title="Delete the cloud copy" text="Your devices keep everything.">
                {toggle('delete', 'Delete…')}
              </Item>
            )}
            {open === 'delete' && on && <DeleteCopy sync={sync} onDone={() => setOpen(null)} />}
          </div>
        </>
      )}
    </div>
  );
}

/** For shared computers. The desktop and phone app is uninstalled instead. */
function RemoveAll({ signOut, copy }: { signOut(): Promise<unknown>; copy?: boolean }) {
  const [step, setStep] = useState<'ask' | 'busy' | null>(null);
  if (isTauri()) return null;
  return (
    <>
      <h4>This browser</h4>
      <div className="set-card">
        <Item
          title="Remove everything from this browser"
          text={
            step
              ? `Charts, scripts, alerts, paper trading and sign-in are deleted here. ${copy ? 'Your cloud copy stays.' : 'This cannot be undone.'} If you signed in on openwick.io too, sign out there as well.`
              : 'For shared computers'
          }
        >
          {step ? (
            <span className="set-actions">
              <button
                type="button"
                className="btn"
                disabled={step === 'busy'}
                onClick={() => setStep(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn danger"
                disabled={step === 'busy'}
                onClick={() => {
                  setStep('busy');
                  void removeAll(signOut);
                }}
                data-testid="remove-all"
              >
                Remove
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="btn"
              onClick={() => setStep('ask')}
              data-testid="remove-ask"
            >
              Remove…
            </button>
          )}
        </Item>
      </div>
    </>
  );
}

function Item(p: { title: string; text: string; children: ReactNode }) {
  return (
    <div className="set-row">
      <SetText title={p.title}>{p.text}</SetText>
      {p.children}
    </div>
  );
}

function DeviceName(p: { name: string; save(name: string): Promise<void>; children: string }) {
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState('');
  if (name === null)
    return (
      <span className="set-text">
        <button
          type="button"
          className="sync-name"
          aria-label={`Rename ${p.name}`}
          onClick={() => setName(p.name)}
        >
          {p.name}
          <Icon name="pencil" size={13} />
        </button>
        <small>{p.children}</small>
      </span>
    );
  const done = () => setName(null);
  return (
    <form
      className="sync-rename"
      onSubmit={(e) => {
        e.preventDefault();
        const next = name.trim();
        if (!next || next === p.name) return done();
        p.save(next).then(done, (x) => setError(text(x)));
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation(); // the settings stay open
        done();
      }}
    >
      <input
        autoFocus
        value={name}
        maxLength={40}
        aria-label="Name of the device"
        onChange={(e) => setName(e.target.value)}
      />
      <button type="submit" className="btn">
        Save
      </button>
      {error && <span className="error-text">{error}</span>}
    </form>
  );
}

function label(x: { device: string; kept?: Kept; replaced?: boolean }): string {
  if (!x.kept) return x.device;
  const why = x.replaced ? 'before another device changed it' : 'changed on two devices';
  if (x.kept.kind === 'layout') return `Layout “${x.kept.layout.name}”, ${why}`;
  if (x.kept.kind === 'paper')
    return x.replaced ? `Paper trading account, ${why}` : 'Paper trading account';
  if (x.kept.kind === 'script') return `Script “${x.kept.script.name}”, ${why}`;
  if (x.kept.kind === 'project') return `Studio project “${x.kept.project.name}”, ${why}`;
  return x.kept.kind === 'drawings' ? 'Before a restore' : 'One drawing, changed on two devices';
}

function Versions({ sync, onDone }: { sync: SyncUi; onDone(): void }) {
  const c = sync.controller!;
  const [list, setList] = useState<Awaited<ReturnType<typeof c.versions>> | null>(null);
  const [error, setError] = useState('');
  const { market } = sync;
  useEffect(() => {
    let live = true;
    c.versions(market).then(
      (l) => live && setList(l),
      (e) => live && setError(text(e)),
    );
    return () => {
      live = false;
    };
  }, [c, market]);
  if (error) return <p className="set-inner error-text">{error}</p>;
  if (!list) return <p className="set-inner fine">Loading…</p>;
  if (!list.length) return <p className="set-inner fine">No older versions yet.</p>;
  const use = async (x: (typeof list)[number]) => {
    try {
      const k = x.kept;
      if (!k) await sync.restoreDrawings(await c.version(market, x.rev!));
      else if (k.kind === 'layout') sync.restoreLayout(k.layout);
      else if (k.kind === 'drawings') await sync.restoreDrawings(k.items);
      else if (k.kind === 'paper') await c.usePaper(k.account);
      else if (k.kind === 'script') sync.restoreScript(k.script);
      else if (k.kind === 'project') sync.restoreProject(k.project);
      else {
        const { drawing } = k;
        await sync.restoreDrawings([...sync.current().filter((d) => d.id !== drawing.id), drawing]);
      }
      onDone();
    } catch (e) {
      setError(text(e));
    }
  };
  return (
    <ul className="set-inner sync-devices">
      {list.map((x) => (
        <li key={x.id}>
          <span>
            {when(x.at)}
            <small>{label(x)}</small>
          </span>
          <button type="button" className="btn" onClick={() => void use(x)}>
            Restore
          </button>
        </li>
      ))}
    </ul>
  );
}

const WHY = {
  sync: 'Before sync was turned on',
  account: 'Before switching accounts',
  restore: 'Before a restore',
};

function Backups({ sync, list, onDone }: { sync: SyncUi; list: Backup[]; onDone(): void }) {
  const [error, setError] = useState('');
  const { email } = sync.view;
  const foreign = (b: Backup) => !!b.owner && !!email && b.owner !== email;
  return (
    <div className="set-inner">
      <p className="fine">
        Restore brings these back. Newer charts stay. If you have a paper account here already, the
        old one goes to the older versions.
        {list.some(foreign) && ` Charts of another account are added to ${email}.`}
      </p>
      <ul className="sync-devices">
        {list.map((b) => (
          <li key={b.id}>
            <span>
              {when(b.at)}
              <small>
                {[
                  foreign(b) ? `Charts of ${b.owner}` : WHY[b.why],
                  b.paper && 'paper trading',
                  howMany(b) || (!b.paper && 'watchlist'),
                ]
                  .filter(Boolean)
                  .join(', ')}
              </small>
            </span>
            <button
              type="button"
              className="btn"
              onClick={() =>
                sync.controller!.restoreBackup(b.id).then(onDone, (e) => setError(text(e)))
              }
            >
              Restore
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}

function DeleteCopy({ sync, onDone }: { sync: SyncUi; onDone(): void }) {
  const c = sync.controller!;
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const act = (f: () => Promise<unknown>, then: () => void) => {
    setError('');
    f().then(then, (e) => setError(text(e)));
  };
  return (
    <div className="set-inner">
      <p className="fine">
        Removes everything from the cloud. Your devices keep what they have and stop syncing.
      </p>
      {sent ? (
        <form
          className="sync-row"
          onSubmit={(e) => {
            e.preventDefault();
            act(() => c.deleteCopy(code.trim()), onDone);
          }}
        >
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Code from our email"
            aria-label="Code from our email"
            inputMode="numeric"
            autoComplete="one-time-code"
          />
          <button type="submit" className="btn danger" disabled={code.trim().length < 6}>
            Delete
          </button>
        </form>
      ) : (
        <button
          type="button"
          className="btn danger"
          onClick={() => act(c.sendDeleteCode, () => setSent(true))}
        >
          Email me a code
        </button>
      )}
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}
