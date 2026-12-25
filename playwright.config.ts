import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list']],
  use: { baseURL: 'http://localhost:4173', locale: 'de-DE', timezoneId: 'Europe/Berlin' },
  // The built app, because only that has the service worker. The Google values are made up;
  // e2e/google.ts plays Google.
  webServer: {
    command:
      'npx vite build --outDir dist-e2e --logLevel warn && ' +
      'npx vite preview --outDir dist-e2e --port 4173 --strictPort',
    url: 'http://localhost:4173',
    env: { VITE_GOOGLE_CLIENT_ID: 'test-client', VITE_GOOGLE_API_KEY: 'test-key', VITE_GOOGLE_APP_ID: '1' },
  },
  projects: [
    {
      name: 'phone',
      use: { browserName: 'chromium', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    },
    {
      name: 'tablet',
      use: { browserName: 'chromium', viewport: { width: 1024, height: 1366 }, hasTouch: true },
    },
    ...(process.env.CI
      ? [{ name: 'webkit', use: { browserName: 'webkit' as const, viewport: { width: 390, height: 844 }, hasTouch: true } }]
      : []),
  ],
});
