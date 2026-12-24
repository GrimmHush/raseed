import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertTestDatabase, databaseNameFromUrl } from './assert-test-database.ts';

/**
 * The password of the platform admins the suite creates. The emails are per run (the CLI refuses a taken one), one
 * admin per spec: each enrols its own authenticator through the UI (M10 gap 7) and keeps the secret it read there,
 * so neither spec depends on the other having run.
 */
export const PLATFORM_ADMIN_PASSWORD = 'platform admin e2e password';

/**
 * D-053: a platform admin is created only by `platform:create-admin`, so the suite creates one with
 * that same script. Not through the package script: it reads ../../.env, whose unprefixed URLs name
 * the DEV database. The script is run with tsx directly, the five TEST_* URLs mapped onto the names
 * PrismaService reads (as playwright.config.ts does for the API), after the TEST_PLATFORM url is
 * checked to name the test database. It needs packages/shared/dist, which the API webServer's build
 * has just produced.
 */
function createPlatformAdmin(prefix: string): string {
  const expected = databaseNameFromUrl(process.env.TEST_DATABASE_URL!);
  const platformDb = databaseNameFromUrl(process.env.TEST_PLATFORM_DATABASE_URL!);
  if (platformDb !== expected) {
    throw new Error(`TEST_PLATFORM_DATABASE_URL names "${platformDb}", not the test database "${expected}"; refusing to write to it`);
  }
  const email = `${prefix}-${Date.now()}@example.com`;
  const apiDir = fileURLToPath(new URL('../apps/api', import.meta.url));
  // One command line through the shell, which Windows needs to run pnpm.cmd. Every value in it is ours and
  // has no spaces or shell characters; the password goes in the environment, never argv (as the CLI requires).
  const result = spawnSync(`pnpm exec tsx scripts/create-platform-admin.ts --email ${email} --name E2E-Platform`, {
    cwd: apiDir,
    shell: true,
    encoding: 'utf8',
    env: {
      ...process.env,
      DATABASE_URL: process.env.TEST_DATABASE_URL!,
      MIGRATION_DATABASE_URL: process.env.TEST_MIGRATION_DATABASE_URL!,
      AUTH_DATABASE_URL: process.env.TEST_AUTH_DATABASE_URL!,
      PLATFORM_DATABASE_URL: process.env.TEST_PLATFORM_DATABASE_URL!,
      ADMIN_DATABASE_URL: process.env.TEST_ADMIN_DATABASE_URL!,
      PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER ?? 'fake',
      FAKE_PAYMENT_SECRET: process.env.FAKE_PAYMENT_SECRET ?? 'test-fake-payment-secret-0123456789abcdef',
      PLATFORM_JWT_SECRET: process.env.PLATFORM_JWT_SECRET ?? 'test-platform-jwt-secret-0123456789abcdef',
      PLATFORM_ADMIN_PASSWORD,
    },
  });
  if (result.status !== 0) {
    throw new Error(`platform:create-admin failed (exit ${result.status}):\n${result.stdout}\n${result.stderr}`);
  }
  return email;
}

// Runs after the webServers are up, whether Playwright started them or reused
// ones already listening, so it covers both.
export default async function globalSetup(): Promise<void> {
  await assertTestDatabase('http://localhost:3000', process.env.TEST_DATABASE_URL!);
  // Workers inherit the environment the global setup leaves behind.
  process.env.E2E_PLATFORM_ADMIN_EMAIL = createPlatformAdmin('e2e-platform');
  process.env.E2E_PLATFORM_MFA_ADMIN_EMAIL = createPlatformAdmin('e2e-platform-mfa');
  // M12 Task 12: the a11y spec enrols its own admin to scan the console's screens.
  process.env.E2E_PLATFORM_A11Y_ADMIN_EMAIL = createPlatformAdmin('e2e-platform-a11y');
  // M29: and the keyboard walk of the same screens (keyboard-routes.spec.ts).
  process.env.E2E_PLATFORM_KEYBOARD_ADMIN_EMAIL = createPlatformAdmin('e2e-platform-kbd');
}
