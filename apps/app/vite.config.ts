import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Fixed port + strictPort so tauri.conf.json devUrl always matches.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 5173, strictPort: true, host: process.env.TAURI_DEV_HOST || false },
  build: { target: 'es2022', sourcemap: true },
});
