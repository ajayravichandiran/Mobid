import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e/isolated',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:43173',
    serviceWorkers: 'block',
    trace: 'off',
    launchOptions: { args: [
      '--disable-background-networking', '--disable-component-update', '--disable-sync',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ] },
  },
  projects: [{ name: 'Mobile Edge', use: { ...devices['Pixel 7'], defaultBrowserType: 'chromium', channel: 'msedge' } }],
  webServer: {
    command: 'node e2e/isolated/server.mjs',
    url: 'http://127.0.0.1:43173/__bidmob_isolated_ready',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
