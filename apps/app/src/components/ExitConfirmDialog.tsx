import { Modal } from './ui';

/** Android: asked when the back button would close the app (issue #1). */
export function ExitConfirmDialog(p: { onCancel(): void; onExit(): void }) {
  return (
    <Modal
      title="Exit Openwick?"
      onClose={p.onCancel}
      width={340}
      testId="exit-confirm"
      backClose={false}
      footer={
        <>
          <button type="button" className="btn" onClick={p.onCancel} data-testid="exit-no">
            No
          </button>
          <button type="button" className="btn primary" onClick={p.onExit} data-testid="exit-yes">
            Yes
          </button>
        </>
      }
    >
      <p>Do you really want to exit the app?</p>
      <p className="muted">Press back again to exit.</p>
    </Modal>
  );
}
