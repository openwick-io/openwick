import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests and the trader-agent harness drive the real app in Chromium.
 * `pnpm e2e` starts the dev server itself (or reuses one on :5173).
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  fullyParallel: true,
  reporter: [['list']],
  use: {
    baseURL: process.env.OPENWICK_URL ?? 'http://localhost:5173',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: [
    ...(process.env.OPENWICK_URL
      ? []
      : [
          {
            command: 'pnpm dev --port 5173 --strictPort',
            url: 'http://localhost:5173',
            reuseExistingServer: true,
            timeout: 120_000,
          },
        ]),
    // Mock Openwick platform (auth + marketplace API) for e2e/auth.spec.ts
    {
      command: 'node e2e/mock-platform/server.mjs',
      url: 'http://localhost:4390/health',
      reuseExistingServer: true,
      timeout: 30_000,
    },
  ],
});
