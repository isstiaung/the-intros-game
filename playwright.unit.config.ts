import { defineConfig } from '@playwright/test'

/**
 * Unit tests: pure logic, no server and no browser, done in seconds.
 *
 * These run on Playwright's own runner rather than Vitest. Vitest brings Vite,
 * whose optional peer range for esbuild pushed the esbuild that
 * @opennextjs/cloudflare imports (without declaring it) out of the top of
 * node_modules — and the Worker build stopped working.
 */
export default defineConfig({
  testDir: 'tests/unit',
  testMatch: '**/*.test.ts',
  fullyParallel: true,
  reporter: 'list',
})
