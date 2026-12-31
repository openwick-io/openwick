import { Component, type ReactNode } from 'react';
import { WORKSPACE_KEY } from '../state/workspace';
import { FLAG_KEY } from '../sync/notes';

/** What is on the screen at the start and can come from another device. */
const OPEN = [WORKSPACE_KEY, 'openwick.paper'];

/** Instead of an empty window. Nothing is deleted: the charts that were open are set aside. */
function startFresh(): void {
  const ls = window.localStorage;
  const flag = ls.getItem(FLAG_KEY);
  if (flag) ls.setItem(FLAG_KEY, JSON.stringify({ ...(JSON.parse(flag) as object), on: false }));
  for (const key of OPEN) {
    const text = ls.getItem(key);
    if (text === null) continue;
    // Each time under its own name, so that nothing is lost if it happens twice.
    const aside = `openwick.broken.${Date.now()}.${key}`;
    try {
      ls.setItem(aside, text);
      ls.removeItem(key);
    } catch {
      // No room for both at once.
      ls.removeItem(key);
      try {
        ls.setItem(aside, text);
      } catch {
        ls.setItem(key, text);
      }
    }
  }
}

export class Crash extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override render() {
    if (!this.state.failed) return this.props.children;
    const again = (first?: () => void) => () => {
      try {
        first?.();
      } finally {
        window.location.reload();
      }
    };
    return (
      <div className="crash" role="alert" data-testid="crash">
        <h1>Openwick ran into a problem</h1>
        <p>Your drawings and scripts are saved.</p>
        <div className="set-actions">
          <button type="button" className="btn primary" onClick={again()}>
            Start again
          </button>
          <button type="button" className="btn" onClick={again(startFresh)}>
            Start with new charts
          </button>
        </div>
        <p className="fine">
          New charts: your layout and paper account are set aside, and sync is turned off.
        </p>
      </div>
    );
  }
}
