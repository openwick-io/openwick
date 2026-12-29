import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Standalone (default, also used by Tauri): base `/`, port 5173 + strictPort so tauri.conf.json
 * devUrl always matches.
 *
 * Embedded in the website (`--mode embed`, scripts `dev:embed` / `build:embed`): served under
 * `/app/` (override with OPENWICK_BASE). The dev server runs on 5174 behind the website's Vite
 * proxy at 5173, so the HMR client must connect back through 5173 (`hmr.clientPort`).
 */
export default defineConfig(({ mode }) => {
  const embed = mode === 'embed';
  const base = process.env.OPENWICK_BASE || (embed ? '/app/' : '/');
  return {
    base,
    plugins: [react()],
    clearScreen: false,
    server: embed
      ? {
          port: Number(process.env.OPENWICK_APP_PORT) || 5174,
          strictPort: true,
          hmr: { clientPort: Number(process.env.OPENWICK_HMR_CLIENT_PORT) || 5173 },
        }
      : { port: 5173, strictPort: true, host: process.env.TAURI_DEV_HOST || false },
    build: {
      target: 'es2022',
      sourcemap: true,
      outDir: 'dist',
      // The installed app has a second page, for API keys and confirmations (src/trusted). The website does not.
      ...(embed ? {} : { rollupOptions: { input: ['index.html', 'trusted.html'] } }),
    },
    // The script engine worker lazy-loads the wasm glue (code-splitting needs ES workers).
    worker: { format: 'es' as const },
  };
});
