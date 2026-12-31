import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Crash } from './components/Crash';
import { isTauri } from './data/tauri';
import { routeExternalLinks } from './lib/externalLinks';
import { listenForRemoval } from './lib/removeAll';
import './styles.css';

listenForRemoval();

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
