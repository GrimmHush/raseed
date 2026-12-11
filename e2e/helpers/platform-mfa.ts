import type { Page } from '@playwright/test';
import { expect } from '../fixtures.ts';
import arPlatform from '../../apps/web/src/locales/ar/platform.json' with { type: 'json' };
import { base32Decode, stepAt, totpAt } from './totp.ts';

/** The platform console's password step, in Arabic (the suite's storage state). */
export async function platformPasswordStep(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/platform/login');
  await page.getByLabel(arPlatform.login.email, { exact: true }).fill(email);
  await page.getByLabel(arPlatform.login.password, { exact: true }).fill(password);
  await page.getByRole('button', { name: arPlatform.login.submit }).click();
}

export interface Enrolment {
  secret: Buffer;
  /** The TOTP step the enrolment code was for. The server keeps it: the next sign-in needs a later step. */
  step: number;
  recoveryCodes: string[];
}

/**
 * M10 gap 7, Ruling M10-b: an admin with no authenticator, just past the password step, enrols the way a person
 * would. The key is read from the screen (as typed into an app by hand), the QR is checked to be a real PNG, the
 * code is computed here, and the 10 recovery codes are kept before "I have saved them" opens the console.
 */
export async function enrolThroughUi(page: Page): Promise<Enrolment> {
  await expect(page.getByRole('heading', { name: arPlatform.mfa.enroll.title })).toBeVisible();
  const qr = page.getByRole('img', { name: arPlatform.mfa.enroll.qrAlt });
  await expect(qr).toHaveAttribute('src', /^data:image\/png;base64,/);
  await expect.poll(() => qr.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

  const key = await page.locator('dd code').textContent();
  const secret = base32Decode(key ?? '');
  const step = stepAt();
  await page.getByLabel(arPlatform.mfa.enroll.code, { exact: true }).fill(totpAt(secret, step));
  await page.getByRole('button', { name: arPlatform.mfa.enroll.submit }).click();

  const list = page.getByRole('list', { name: arPlatform.mfa.recovery.title });
  await expect(list.getByRole('listitem')).toHaveCount(10);
  const recoveryCodes = await list.getByRole('listitem').allTextContents();
  await page.getByRole('button', { name: arPlatform.mfa.recovery.saved }).click();
  return { secret, step, recoveryCodes };
}
