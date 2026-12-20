import { defineConfig, devices } from '@playwright/test';

// The API reads its configuration from the environment, and `start` (plain
// `node dist/main.js`) does not go through dotenv-cli the way `dev` does. Load
// .env here so a local run and CI (which writes .env) take the same path.
// Missing file is fine: a CI runner or a shell may already export everything.
try {
  process.loadEnvFile(`${import.meta.dirname}/.env`);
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
  'TEST_PLATFORM_DATABASE_URL',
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
  // and one database.
  //
  // It IS partly a rate-limit concession now. Signup and login are throttled per
  // client IP (docs/DECISIONS.md D-008, landed 2026-11-11), and every request in
  // this suite arrives from one address, so parallel workers would multiply the
  // hits in a window without multiplying the allowance. The webServer env below
  // raises the limits for the API this config starts; with the production defaults
  // (5 signups / 900 s) the four signups in e2e/ would sit one under the ceiling
  // and a single retry would turn into a 429.
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  // M25 (e2e/visual.spec.ts, docs/runbooks/visual-baselines.md): one set of baselines, made on the Linux CI runner, so
  // no platform in the name. `updateSnapshots` is left at its default on purpose: a missing baseline is written and its
  // test fails, which is how a new baseline is fetched from CI. Never 'missing' (writes and passes) or 'all'.
  snapshotPathTemplate: '{testDir}/{testFileName}-snapshots/{arg}-{projectName}{ext}',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled', caret: 'hide' } },
  use: {
    baseURL: 'http://localhost:5173',
    // The specs were written Arabic-first; the product default is now English (spec 2026-12-04).
    storageState: './e2e/arabic-first.storage.json',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' }, testIgnore: /mobile-.*\.spec\.ts/ },
    // M25: a phone (412x839, touch, mobile UA) for the specs written for it. A context a spec opens itself with
    // browser.newContext does not inherit these options, so a phone spec uses test.use and the `page`/`context` fixtures.
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /(mobile-.*|visual)\.spec\.ts/ },
  ],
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
        PLATFORM_DATABASE_URL: process.env.TEST_PLATFORM_DATABASE_URL!,
        ADMIN_DATABASE_URL: process.env.TEST_ADMIN_DATABASE_URL!,
        // Auth rate limits RAISED, not switched off (docs/DECISIONS.md D-008):
        // ThrottlerGuard still runs on every signup and login here. The specs make
        // four signups and three logins from one address, and `reuseExistingServer`
        // keeps the in-memory buckets alive between local runs, so the production
        // 15-minute signup window would refuse a second run of the suite.
        //
        // CAVEAT: this only applies when Playwright STARTS the API. With a server
        // already on :3000 (reuseExistingServer, true outside CI) these values are
        // whatever that process booted with -- if the browser suite ever fails with
        // a 429, restart the API before looking anywhere else.
        //
        // M8: every user the flows seed now changes its temporary password through the API (a login and a
        // change-password call, both on the login bucket, Ruling T9-a), so the seeding of m2 to m6 makes
        // well over 50 login-bucket hits inside one 60-second window: the login limit is 200 here.
        AUTH_LOGIN_RATE_LIMIT: '200',
        AUTH_LOGIN_RATE_TTL: '60',
        AUTH_SIGNUP_RATE_LIMIT: '50',
        AUTH_SIGNUP_RATE_TTL: '60',
        // M14-i (D-111): the per-user and per-company limits, raised the same way (the guard still runs and
        // counts); the suite's users sync, export and click through far faster than a person.
        USER_RATE_LIMIT: '100000',
        SYNC_RATE_LIMIT: '100000',
        IMPORT_RATE_LIMIT: '100000',
        EXPORT_RATE_LIMIT: '100000',
        // D-052: the fake provider is refused unless NODE_ENV is explicitly development or test (M6 final
        // review). This API serves the test database, so it says so, whatever the shell or .env had.
        NODE_ENV: 'test',
        // D-052: the browser suite pays through the fake provider, as apps/api/test/setup-env.ts does.
        PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER ?? 'fake',
        FAKE_PAYMENT_SECRET: process.env.FAKE_PAYMENT_SECRET ?? 'test-fake-payment-secret-0123456789abcdef',
        // D-053: the platform-admin token secret, required at boot, as apps/api/test/setup-env.ts sets it.
        PLATFORM_JWT_SECRET: process.env.PLATFORM_JWT_SECRET ?? 'test-platform-jwt-secret-0123456789abcdef',
        // D-052: the fake provider's card redirect is PUBLIC_WEB_URL + /billing/fake-checkout, so it must be the
        // origin this suite serves (vite preview on :5173, use.baseURL above), whatever .env says.
        PUBLIC_WEB_URL: 'http://localhost:5173',
      },
    },
    {
      // The built bundle, served by `vite preview`, not the dev server: these specs
      // are the only layer that exercises what ships, and a Vite dev server is a
      // watcher, which this project does not run. The web `build` script typechecks
      // first, so a type error fails here as a build failure rather than as a
      // puzzling blank page.
      //
      // vite.config.ts proxies /api to :3000 (preview inherits `server.proxy`) and
      // pins `preview.port` to 5173, which preview does NOT inherit. That proxy is
      // what keeps web and API same-origin so the SameSite=Lax refresh cookie is
      // actually sent.
      //
      // CAVEAT, the same shape as the API's below: with a server already on :5173
      // (reuseExistingServer, true outside CI) this suite runs against whatever that
      // process is serving -- a dev server among them. Nothing here can detect that;
      // stop anything on :5173 before trusting a local run as a test of the bundle.
      command: 'pnpm --filter @raseed/web build && pnpm --filter @raseed/web preview',
      port: 5173,
      reuseExistingServer: !process.env.CI,
      // `tsc --noEmit && vite build` from cold passes the 60s default, which would
      // read as a broken suite rather than as a slow build.
      timeout: 180_000,
      // The bundle that ships is built with NODE_ENV=production. This process has
      // loaded .env, whose NODE_ENV is development locally and test in CI, and a
      // webServer inherits it: Vite would then build React's development bundle and
      // Workbox an unminified sw.js, which scripts/check-sw.mjs (D-047) refuses, so
      // the build failed before any spec ran (found in M5 Task 8).
      env: { ...(process.env as Record<string, string>), NODE_ENV: 'production' },
    },
  ],
});
