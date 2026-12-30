import { useEffect, useState } from 'react';
import type { SyncUi } from '../state/useSync';
import type { Kept } from '../sync/records';
import { Switch } from './ui';

const when = (ms: number) =>
  new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const text = (e: unknown) => (e instanceof Error && e.message ? e.message : 'That did not work.');

/** Settings → Account: account sync. */
export function SyncSection({
  sync,
  siteUrl,
  onDone,
}: {
  sync: SyncUi;
  siteUrl: string;
  onDone(): void;
}) {
  const { view: v, controller: c } = sync;
  const [open, setOpen] = useState<'versions' | 'delete' | null>(null);
  useEffect(() => void c?.look(), [c]); // devices may have been added meanwhile
  if (!c || v.state === 'hidden') return null;
  const on = v.state === 'on' || v.state === 'allow';
  const status = v.browser
    ? 'Finish signing in in your browser.'
    : v.working
      ? 'Syncing…'
      : (v.note ?? (on && v.last ? `Synced at ${when(v.last)}` : null));
  return (
    <div className="sync-section" data-testid="sync">
      <label className="field">
        <span>Account sync</span>
        <Switch
          checked={on}
          onChange={(x) => (x ? void c.turnOn() : c.turnOff())}
          label="Account sync"
        />
      </label>
      <p className="fine">
        Your drawings and layouts on all your devices. Exchange keys never leave this device.
      </p>
      {status && (
        <p className="fine" role="status" data-testid="sync-status">
          {status}
        </p>
      )}
      {v.browser && (
        <button type="button" className="btn" onClick={() => c.cancel()}>
          Cancel
        </button>
      )}
      {v.state === 'allow' && !v.browser && (
        <button type="button" className="btn" onClick={() => void c.turnOn()}>
          Sign in again
        </button>
      )}
      {v.state === 'plan' && (
        <div className="sync-row">
          <button
            type="button"
            className="btn primary"
            onClick={() => void c.startTrial()}
            data-testid="sync-trial"
          >
            Try it free for 14 days
          </button>
          <a className="btn" href={`${siteUrl}/account#plan`} target="_blank" rel="noreferrer">
            See plans
          </a>
        </div>
      )}
      {v.state === 'ask' && (
        <div className="sync-row">
          <p className="fine">
            The charts here were synced with {v.owner}. Add them to this account?
          </p>
          <button type="button" className="btn" onClick={() => void c.turnOn(true)}>
            Add them
          </button>
        </div>
      )}
      {v.state === 'on' && (
        <>
          <ul className="sync-devices">
            {v.devices.map((d) => (
              <li key={d.id}>
                <span>
                  {d.name}
                  <small>{d.current ? 'This device' : when(d.last_seen)}</small>
                </span>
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
          <div className="sync-row">
            <button
              type="button"
              className="linklike"
              onClick={() => setOpen(open === 'versions' ? null : 'versions')}
              data-testid="sync-versions"
            >
              Older versions of {sync.market}
            </button>
            <button
              type="button"
              className="linklike"
              onClick={() => setOpen(open === 'delete' ? null : 'delete')}
              data-testid="sync-delete"
            >
              Delete the cloud copy
            </button>
          </div>
          {open === 'versions' && <Versions sync={sync} onDone={onDone} />}
          {open === 'delete' && <DeleteCopy sync={sync} onDone={() => setOpen(null)} />}
        </>
      )}
    </div>
  );
}

function label(x: { device: string; kept?: Kept }): string {
  if (!x.kept) return x.device;
  if (x.kept.kind === 'layout') return `Layout “${x.kept.layout.name}”, changed on two devices`;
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
  if (error) return <p className="error-text">{error}</p>;
  if (!list) return <p className="fine">Loading…</p>;
  if (!list.length)
    return <p className="fine">No older versions yet. They are kept for 30 days.</p>;
  const use = async (x: (typeof list)[number]) => {
    try {
      const k = x.kept;
      if (!k) await sync.restoreDrawings(await c.version(market, x.rev!));
      else if (k.kind === 'layout') sync.restoreLayout(k.layout);
      else if (k.kind === 'drawings') await sync.restoreDrawings(k.items);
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
    <ul className="sync-devices">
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
    <div>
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
