import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Crash } from './components/Crash';
import { isTauri } from './data/tauri';
import { routeExternalLinks } from './lib/externalLinks';
import { listenForRemoval } from './lib/removeAll';
import { renameOldDrawings } from './state/oldNames';
import './styles.css';

listenForRemoval();
try {
  renameOldDrawings(window.localStorage);
} catch {
  /* the browser blocks the storage: there is nothing to rename */
}

if (isTauri())
  routeExternalLinks((url) =>
    import('@tauri-apps/api/core').then(({ invoke }) => invoke('open_external', { url })),
  );

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <Crash>
      <App />
    </Crash>
  </StrictMode>,
);
