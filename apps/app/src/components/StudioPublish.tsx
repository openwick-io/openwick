import { useState } from 'react';
import { kindOf } from '@openwick/studio';
import type { Files } from '../studio/project';
import type { RemoteLink } from '../studio/store';
import type { PublishInput } from '../market/client';
import { Modal } from './ui';

/** Publish the open Studio project as an open-source listing on openwick.io (or update/unpublish the one it is linked to). */
export function StudioPublishDialog(p: {
  name: string;
  files: Files;
  remote?: RemoteLink;
  siteUrl: string;
  onPublish(input: PublishInput): Promise<{ id: string; slug: string }>;
  onUnpublish(remoteId: string): Promise<void>;
  onLinked(remote: RemoteLink | undefined): void;
  onClose(): void;
}) {
  const [summary, setSummary] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<RemoteLink | null>(null);
  const kind = kindOf(p.files);
  const fileCount = Object.keys(p.files).length;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const publish = () =>
    run(async () => {
      const r = await p.onPublish({
        remoteId: p.remote?.id,
        kind,
        title: p.name,
        source: p.files['main.star'] ?? '',
        files: p.files,
        summary: summary.trim() || undefined,
      });
      p.onLinked(r);
      setDone(r);
    });
  const unpublish = () =>
    run(async () => {
      if (!p.remote) return;
      await p.onUnpublish(p.remote.id);
      p.onLinked(undefined);
      p.onClose();
    });

  const link = done ?? p.remote;
  return (
    <Modal
      title="Publish to the Marketplace"
      onClose={p.onClose}
      width={480}
      testId="studio-publish-dialog"
    >
      {done ? (
        <>
          <p data-testid="studio-publish-done">
            “{p.name}” is published. Anyone can now find it in the Marketplace.
          </p>
          <p>
            <a
              href={`${p.siteUrl}/s/${encodeURIComponent(done.slug)}`}
              target="_blank"
              rel="noreferrer"
            >
              View the listing on openwick.io
            </a>
          </p>
          <div className="modal-actions">
            <button type="button" className="btn primary" onClick={p.onClose}>
              Done
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="mk-note">
            Publishes “{p.name}” ({kind}, {fileCount} file{fileCount === 1 ? '' : 's'}) as an
            open-source listing. Everyone can read, run and copy the code.
          </p>
          <label className="field">
            <span>Short description (optional)</span>
            <textarea
              rows={3}
              maxLength={280}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              data-testid="studio-publish-summary"
            />
          </label>
          {err && (
            <p className="mk-error" role="alert">
              {err}
            </p>
          )}
          <div className="modal-actions">
            {link && (
              <button type="button" className="btn" disabled={busy} onClick={unpublish}>
                Unpublish
              </button>
            )}
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={publish}
              data-testid="studio-publish-confirm"
            >
              {busy ? 'Publishing…' : p.remote ? 'Publish update' : 'Publish'}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
