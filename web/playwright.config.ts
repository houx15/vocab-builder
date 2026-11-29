import { defineConfig, devices } from '@playwright/test'

// Run via scripts/e2e.sh (it prepares the database and the dev server).
export default defineConfig({
  testDir: './e2e',
  timeout: 240_000,
  workers: 1, // the journey restarts the shared API process with a shifted clock
  retries: 0,
  reporter: [['list']],
  use: { baseURL: process.env.E2E_BASE ?? 'http://localhost:5174', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'tablet', use: { ...devices['iPad (gen 7) landscape'], browserName: 'chromium' } },
  ],
})
