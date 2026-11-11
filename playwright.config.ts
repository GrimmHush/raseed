import { defineConfig } from '@playwright/test';

// The API reads its configuration from the environment, and `start` (plain
// `node dist/main.js`) does not go through dotenv-cli the way `dev` does. Load
// .env here so a local run and CI (which writes .env) take the same path.
// Missing file is fine: a CI runner or a shell may already export everything.
try {
  process.loadEnvFile(`${__dirname}/.env`);
} catch {
  // fall through to the required-variable check below
}

// These specs create companies, so they must never touch the dev database.
// Fail loudly rather than fall back to DATABASE_URL, mirroring
// apps/api/test/setup-env.ts.
const required = [
  'TEST_DATABASE_URL',
  'TEST_MIGRATION_DATABASE_URL',
  'TEST_AUTH_DATABASE_URL',
  'TEST_ADMIN_DATABASE_URL',
] as const;
for (const key of required) {
  if (!process.env[key]) throw new Error(`${key} must be set to run the browser e2e suite`);
}

export default defineConfig({
  testDir: './e2e',
  testMatch: '*.spec.ts',
  // Refuses to run if the API (started or reused) is not on the test database.
  globalSetup: './e2e/global-setup.ts',
  // One worker: every spec signs up a fresh company, but they share one API process
  // and one database. (Not a rate-limit concession -- rate-limited login is still
  // deferred, see D-008.)
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: [
    {
      // Built first: `start` runs dist/main.js. The api build also builds
      // @raseed/shared, whose runtime entry is dist.
      command: 'pnpm --filter @raseed/api build && pnpm --filter @raseed/api start',
      port: 3000,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      env: {
        ...(process.env as Record<string, string>),
        DATABASE_URL: process.env.TEST_DATABASE_URL!,
        MIGRATION_DATABASE_URL: process.env.TEST_MIGRATION_DATABASE_URL!,
        AUTH_DATABASE_URL: process.env.TEST_AUTH_DATABASE_URL!,
        ADMIN_DATABASE_URL: process.env.TEST_ADMIN_DATABASE_URL!,
      },
    },
    {
      // vite.config.ts proxies /api to :3000, which keeps web and API
      // same-origin so the SameSite=Lax refresh cookie is actually sent.
      command: 'pnpm --filter @raseed/web dev',
      port: 5173,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
