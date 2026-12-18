import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { expect, test } from './fixtures.ts';
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import { databaseNameFromUrl } from './assert-test-database.ts';

// M11 Task 5 (gap 9), in Arabic (the suite's storage state), against the built bundle:
//   1. a founder signs up with an email: the unverified-trial banner shows (trialVerification 'available');
//   2. the emailed link is not readable from a browser test (no mail is sent to a real inbox), so fixture SQL
//      writes the token row the way the API stores it: the SHA-256 hex of the raw token, for the user's own
//      address, valid 48 hours (apps/api/test/email-verification.e2e-spec.ts writes the same shape);
//   3. opening /verify-email?token=... shows success, the token leaves the address bar, and after "Continue"
//      the banner is gone (the page re-read /me);
//   4. the same link again is refused as used.
// The row is written on the ADMIN connection: raseed_owner is bound by FORCE ROW LEVEL SECURITY (as m6-subscriptions).

const PASSWORD = 'correct horse battery';

interface AdminClient {
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
  $disconnect(): Promise<void>;
}

function adminClient(): AdminClient {
  const adminUrl = process.env.TEST_ADMIN_DATABASE_URL!;
  const expected = databaseNameFromUrl(process.env.TEST_DATABASE_URL!);
  const actual = databaseNameFromUrl(adminUrl);
  if (actual !== expected) {
    throw new Error(`TEST_ADMIN_DATABASE_URL names "${actual}", not the test database "${expected}"; refusing to write to it`);
  }
  const fromApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
  const { PrismaClient } = fromApi('@prisma/client') as {
    PrismaClient: new (options: { datasourceUrl: string }) => AdminClient;
  };
  return new PrismaClient({ datasourceUrl: adminUrl });
}

test('an unverified founder sees the banner, opens the emailed link and the banner goes', async ({ page }) => {
  const stamp = Date.now();
  const email = `e2e-${stamp}-verify@example.com`;
  const token = randomBytes(32).toString('base64url');
  const admin = adminClient();
  try {
    await test.step('the founder signs up and sees the verify-your-email banner', async () => {
      await page.goto('/signup');
      await page.getByLabel(arAuth.signup.companyName, { exact: true }).fill(`Verify Contractors ${stamp}`);
      await page.getByLabel(arAuth.signup.name, { exact: true }).fill('Verify Founder');
      await page.getByLabel(arAuth.signup.email, { exact: true }).fill(email);
      await page.getByLabel(arAuth.signup.password, { exact: true }).fill(PASSWORD);
      await page.getByRole('button', { name: arAuth.signup.submit }).click();
      await expect(page.getByRole('heading', { name: arCommon.dashboard.title })).toBeVisible();

      const banner = page.getByTestId('verification-banner');
      await expect(banner).toBeVisible();
      await expect(banner).toHaveAttribute('data-variant', 'available');
      await expect(banner).toContainText(/\d{4}-\d{2}-\d{2}/);
      await expect(banner.getByRole('button', { name: arAuth.verifyBanner.resend })).toBeEnabled();
    });

    await test.step('a link is minted straight in the test database', async () => {
      const written = await admin.$executeRawUnsafe(
        `INSERT INTO email_verification_tokens (id, "companyId", "userId", "tokenHash", email, "expiresAt")
         SELECT gen_random_uuid(), u."companyId", u.id, $2, u.email, now() + interval '48 hours'
           FROM users u WHERE u.email = $1`,
        email,
        createHash('sha256').update(token).digest('hex'),
      );
      expect(written).toBe(1);
    });

    await test.step('the link verifies, leaves no token in the address bar, and the banner is gone', async () => {
      await page.goto(`/verify-email?token=${token}`);
      await expect(page.getByText(arAuth.verifyEmail.done_few.replace('{{days}}', '7'))).toBeVisible();
      await expect(page).toHaveURL(/\/verify-email$/);
      expect(page.url()).not.toContain(token);
      await page.getByRole('link', { name: arAuth.verifyEmail.continueApp }).click();
      await expect(page.getByRole('heading', { name: arCommon.dashboard.title })).toBeVisible();
      await expect(page.getByTestId('verification-banner')).toHaveCount(0);
    });

    await test.step('the same link again is refused as used', async () => {
      await page.goto(`/verify-email?token=${token}`);
      await expect(page.getByText(arAuth.verifyEmail.linkInvalid)).toBeVisible();
    });
  } finally {
    await admin.$disconnect();
  }
});
