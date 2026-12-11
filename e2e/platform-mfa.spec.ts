import { expect, test } from './fixtures.ts';
import arErrors from '../apps/web/src/locales/ar/errors.json' with { type: 'json' };
import arPlatform from '../apps/web/src/locales/ar/platform.json' with { type: 'json' };
import { PLATFORM_ADMIN_PASSWORD } from './global-setup.ts';
import { enrolThroughUi, platformPasswordStep } from './helpers/platform-mfa.ts';
import { stepAt, totpAt } from './helpers/totp.ts';

// M10 gap 7, in Arabic, against the built bundle and under the CSP fixture: a platform admin with no authenticator
// (its own, created by e2e/global-setup.ts) enrols from the QR screen, keeps the recovery codes, signs out, signs in
// again with a code from the next step (a used code is refused), signs out, and signs in with a recovery code.

test('the e2e TOTP matches the RFC 6238 SHA1 vector (Ruling R4)', () => {
  expect(totpAt(Buffer.from('12345678901234567890', 'ascii'), Math.floor(59 / 30), 8)).toBe('94287082');
});

test('a platform admin enrols, then signs in with a code and with a recovery code', async ({ page }) => {
  const email = process.env.E2E_PLATFORM_MFA_ADMIN_EMAIL;
  if (!email) throw new Error('E2E_PLATFORM_MFA_ADMIN_EMAIL is set by e2e/global-setup.ts; run through playwright.config.ts');
  const consoleOpen = page.getByRole('heading', { name: arPlatform.companies.title });
  const signOut = async () => {
    await page.getByRole('button', { name: arPlatform.nav.signOut }).click();
    await expect(page.getByRole('heading', { name: arPlatform.login.title })).toBeVisible();
  };

  const enrolment = await test.step('the first sign-in enrols the authenticator', async () => {
    await platformPasswordStep(page, email, PLATFORM_ADMIN_PASSWORD);
    const enrolled = await enrolThroughUi(page);
    await expect(consoleOpen).toBeVisible();
    expect(new Set(enrolled.recoveryCodes).size).toBe(10);
    // Nothing of the second factor is kept by the browser (the session is memory only, as before M10).
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + location.href);
    expect(stored).not.toContain(enrolled.recoveryCodes[0]);
    await signOut();
    return enrolled;
  });

  await test.step('the next sign-in verifies a code; the enrolment code is refused', async () => {
    await platformPasswordStep(page, email, PLATFORM_ADMIN_PASSWORD);
    await expect(page.getByRole('heading', { name: arPlatform.mfa.verify.title })).toBeVisible();
    const code = page.getByLabel(arPlatform.mfa.verify.code, { exact: true });
    await expect(code).toHaveAttribute('inputmode', 'numeric');
    await expect(code).toHaveAttribute('autocomplete', 'one-time-code');

    await code.fill(totpAt(enrolment.secret, enrolment.step));
    await page.getByRole('button', { name: arPlatform.mfa.verify.submit }).click();
    await expect(page.getByRole('alert')).toHaveText(arErrors.MFA_INVALID_CODE);
    await expect(code).toHaveValue('');

    // A code is good for its step and the one either side, and only for a step after the last one used.
    await code.fill(totpAt(enrolment.secret, Math.max(enrolment.step + 1, stepAt())));
    await page.getByRole('button', { name: arPlatform.mfa.verify.submit }).click();
    await expect(consoleOpen).toBeVisible();
    await signOut();
  });

  await test.step('a recovery code signs in once', async () => {
    await platformPasswordStep(page, email, PLATFORM_ADMIN_PASSWORD);
    await page.getByRole('button', { name: arPlatform.mfa.verify.useRecovery }).click();
    await page.getByLabel(arPlatform.mfa.verify.recoveryCode, { exact: true }).fill(enrolment.recoveryCodes[0]!);
    await page.getByRole('button', { name: arPlatform.mfa.verify.submit }).click();
    // Final review I3: the codes left (Arabic uses its "few" form for 3 to 10), then the console.
    await expect(page.getByRole('heading', { name: arPlatform.mfa.recoveryUsed.title })).toBeVisible();
    await expect(page.getByText(arPlatform.mfa.recoveryUsed.remaining_few.replace('{{count}}', '9'))).toBeVisible();
    await page.getByRole('button', { name: arPlatform.mfa.recoveryUsed.continue }).click();
    await expect(consoleOpen).toBeVisible();
  });
});
