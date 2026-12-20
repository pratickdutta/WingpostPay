import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  timeout: 90000,
  use: { baseURL: 'http://localhost:3199' },
  webServer: { command: 'node e2e/server.js', url: 'http://localhost:3199', reuseExistingServer: false },
});
