import { defineConfig, devices } from '@playwright/test'

const PORT = 8799
// Set E2E_SKIP_BUILD=1 to reuse the last build when only the specs changed.
const build = process.env.E2E_SKIP_BUILD ? '' : 'npx opennextjs-cloudflare build && '

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  workers: process.env.CI ? 1 : 2,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1150, height: 1000 },
  },
  webServer: {
    /*
     * The real Worker in workerd — Durable Objects and all — built from the same
     * bundle Cloudflare deploys. Its output is teed to a file so specs can check
     * what the Worker logged, such as playback diagnostics.
     */
    command: `${build}mkdir -p test-logs && npx wrangler dev --port ${PORT} --local 2>&1 | tee test-logs/worker.log`,
    url: `http://127.0.0.1:${PORT}`,
    timeout: 300_000,
    reuseExistingServer: false,
    env: {
      // Build-time values, so a run never depends on anyone's .env.local.
      NEXT_PUBLIC_SPOTIFY_CLIENT_ID: '0'.repeat(32),
      NEXT_PUBLIC_SITE_URL: `http://127.0.0.1:${PORT}`,
    },
  },
})
