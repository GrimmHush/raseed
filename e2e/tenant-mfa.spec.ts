import { request, type APIRequestContext, type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { base32Decode, stepAt, totpAt } from './helpers/totp.ts';
import { settleTemporaryPassword } from './temporary-password.ts';
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import arErrors from '../apps/web/src/locales/ar/errors.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import arSettings from '../apps/web/src/locales/ar/settings.json' with { type: 'json' };

// M14 Task 8 (O1, D-110): tenant two-step sign-in in the browser, in Arabic (the suite's storage state), against the
// built bundle and the real API (TENANT_MFA_KEY comes from .env locally and from the CI workflow).
//  1. A storekeeper turns it on from the account page (the setup key read off the screen, the code computed here,
//     RFC 6238 as e2e/helpers/totp.ts), keeps the 10 recovery codes, signs out, signs in with a code, then with a
//     recovery code (told how many are left); the company's MANAGEMENT user then resets it from the Users screen, and
//     the storekeeper's next sign-in needs the password alone.
//  2. 'an enrolled user's device opens offline after sign-in': the m5-offline sequence after a two-step sign-in. The
//     offline cold start comes from the device's snapshot (D-046), so no code is asked for offline (O1).
// A code is accepted once per 30-second step and the server keeps the last step used: every sign-in after a code
// uses a later step (`nextStep`), never the same one twice.

const API = 'http://localhost:3000';
const PASSWORD = 'correct horse battery';
const PROJECT = 'SITE MFA';
/** A context of the spec's own takes none of the config's `use` options: the origin, the worker and Arabic are said here. */
const CONTEXT = { baseURL: 'http://localhost:5173', serviceWorkers: 'allow', storageState: './e2e/arabic-first.storage.json' } as const;

interface Credentials { email: string; password: string }
interface Seeded { owner: Credentials; storekeeper: Credentials; offlineKeeper: Credentials }

const interpolate = (template: string, values: Record<string, string>): string =>
  template.replace(/{{(\w+)}}/g, (_match, key: string) => values[key] ?? '');

/** A counted string as i18next renders it: Arabic has six plural forms, chosen by the same Intl rules. */
const AR_PLURAL = new Intl.PluralRules('ar');
function counted(group: Record<string, string>, key: string, count: number): string {
  const template = group[`${key}_${AR_PLURAL.select(count)}`];
  if (template === undefined) throw new Error(`no Arabic plural form for ${key} and ${count}`);
  return interpolate(template, { count: String(count) });
}

async function json<T>(response: Awaited<ReturnType<APIRequestContext['post']>>, status: number): Promise<T> {
  expect(response.status(), await response.text()).toBe(status);
  return (await response.json()) as T;
}

/** The next step a code may be computed for: later than the last one spent, and never in the past. */
const nextStep = (last: number) => Math.max(last + 1, stepAt());

async function seed(): Promise<Seeded> {
  const api = await request.newContext({ baseURL: API });
  try {
    const stamp = Date.now();
    const owner = { email: `e2e-${stamp}-mfa-owner@example.com`, password: PASSWORD };
    await json(await api.post('/auth/signup', {
      data: { companyName: 'Two Step Contractors', name: 'MFA Owner', email: owner.email, password: PASSWORD, locale: 'ar' },
    }), 201);
    const login = async () => ({
      authorization: `Bearer ${(await json<{ accessToken: string }>(
        await api.post('/auth/login', { data: { identifier: owner.email, password: PASSWORD, deviceId: `e2e-mfa-owner-${stamp}` } }),
        200,
      )).accessToken}`,
    });
    let founder = await login();
    const projectId = (await json<{ id: string }>(await api.post('/projects', { headers: founder, data: { name: PROJECT } }), 201)).id;
    // The first project becomes the founder's home project, so the token's claim is stale until a new login.
    founder = await login();
    const user = async (slug: string): Promise<Credentials> => {
      const email = `e2e-${stamp}-${slug}@example.com`;
      const created = await json<{ temporaryPassword: string }>(
        await api.post('/users', { headers: founder, data: { name: `MFA ${slug}`, email, role: 'STOREKEEPER', homeProjectId: projectId } }),
        201,
      );
      return { email, password: await settleTemporaryPassword(api, email, created.temporaryPassword, `e2e-settle-${stamp}-${slug}`) };
    };
    return { owner, storekeeper: await user('keeper'), offlineKeeper: await user('offline') };
  } finally {
    await api.dispose();
  }
}

/** Turns two-step sign-in on through the API, as the settings card does: start, then the password and a code. */
async function enrolThroughApi(who: Credentials): Promise<{ secret: Buffer; step: number }> {
  const api = await request.newContext({ baseURL: API });
  try {
    const { accessToken } = await json<{ accessToken: string }>(
      await api.post('/auth/login', { data: { identifier: who.email, password: who.password, deviceId: `e2e-mfa-enrol-${Date.now()}` } }),
      200,
    );
    const headers = { authorization: `Bearer ${accessToken}` };
    const start = await json<{ secret: string }>(await api.post('/me/mfa/enroll/start', { headers, data: {} }), 200);
    const secret = base32Decode(start.secret);
    const step = stepAt();
    await json(await api.post('/me/mfa/enroll/confirm', { headers, data: { currentPassword: who.password, code: totpAt(secret, step) } }), 200);
    return { secret, step };
  } finally {
    await api.dispose();
  }
}

async function passwordStep(page: Page, who: Credentials): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(arAuth.login.identifier, { exact: true }).fill(who.email);
  await page.getByLabel(arAuth.login.password, { exact: true }).fill(who.password);
  await page.getByRole('button', { name: arAuth.login.submit }).click();
}

/** The password, then a code for `step`; lands on the storekeeper's home (Record). */
async function signInWithCode(page: Page, who: Credentials, secret: Buffer, step: number): Promise<void> {
  await passwordStep(page, who);
  await expect(page.getByRole('heading', { level: 1, name: arAuth.mfa.verify.title })).toBeVisible();
  await page.getByLabel(arAuth.mfa.verify.code, { exact: true }).fill(totpAt(secret, step));
  await page.getByRole('button', { name: arAuth.mfa.verify.submit }).click();
  await expect(page.getByRole('heading', { level: 1, name: arMovements.entry.title })).toBeVisible();
}

async function signOut(page: Page): Promise<void> {
  await page.getByTestId('account-menu').click();
  await page.getByRole('button', { name: arCommon.nav.logout }).click();
  await expect(page.getByRole('heading', { level: 1, name: arAuth.login.title })).toBeVisible();
}

test.describe.serial('tenant two-step sign-in (M14, O1)', () => {
  let seeded: Seeded;

  test.beforeAll(async () => {
    seeded = await seed();
  });

  test('enrol from the account page, sign in with a code, then a recovery code; MANAGEMENT resets it', async ({ browser }) => {
    test.slow();
    const context = await browser.newContext(CONTEXT);
    const page = await context.newPage();
    const { storekeeper } = seeded;

    // Password only, before it is on.
    await passwordStep(page, storekeeper);
    await expect(page.getByRole('heading', { level: 1, name: arMovements.entry.title })).toBeVisible();

    await page.goto('/account/password');
    const card = page.getByRole('region', { name: arAuth.mfa.settings.title });
    await expect(card.getByText(arAuth.mfa.settings.off, { exact: true })).toBeVisible();
    await card.getByRole('button', { name: arAuth.mfa.settings.start }).click();
    // The QR is a real PNG (the lazy qrcode chunk, an <img> data URL the CSP allows), the key and link its fallbacks.
    const qr = card.getByRole('img', { name: arAuth.mfa.settings.qrAlt });
    await expect(qr).toHaveAttribute('src', /^data:image\/png;base64,/);
    await expect.poll(() => qr.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    const key = await page.getByTestId('mfa-setup-key').textContent();
    expect(key).toMatch(/^([A-Z2-7]{4} ){7}[A-Z2-7]{4}$/);
    const secret = base32Decode(key ?? '');
    await expect(page.getByTestId('mfa-otpauth-uri')).toHaveText(/^otpauth:\/\/totp\/Raseed%20Stock:/);
    await expect(page.getByRole('link', { name: arAuth.mfa.settings.openLink })).toHaveAttribute('href', /^otpauth:\/\/totp\//);

    let step = stepAt();
    await card.getByLabel(arAuth.mfa.settings.currentPassword, { exact: true }).fill(storekeeper.password);
    await card.getByLabel(arAuth.mfa.settings.code, { exact: true }).fill(totpAt(secret, step));
    await page.getByRole('button', { name: arAuth.mfa.settings.confirm }).click();

    const list = page.getByRole('list', { name: arAuth.mfa.recovery.title });
    await expect(list.getByRole('listitem')).toHaveCount(10);
    const recoveryCodes = await list.getByRole('listitem').allTextContents();
    await page.getByRole('button', { name: arAuth.mfa.recovery.saved }).click();
    await expect(card.getByText(arAuth.mfa.settings.on, { exact: true })).toBeVisible();

    // Signed out, the password alone no longer opens the app: the code step does.
    await signOut(page);
    step = nextStep(step);
    await signInWithCode(page, storekeeper, secret, step);

    // A recovery code instead of the app: told how many are left before the app opens.
    await signOut(page);
    await passwordStep(page, storekeeper);
    await page.getByRole('button', { name: arAuth.mfa.verify.useRecovery }).click();
    await page.getByLabel(arAuth.mfa.verify.recoveryCode, { exact: true }).fill(recoveryCodes[0]!);
    await page.getByRole('button', { name: arAuth.mfa.verify.submit }).click();
    await expect(page.getByRole('heading', { level: 1, name: arAuth.mfa.recoveryUsed.title })).toBeVisible();
    await expect(page.getByText(counted(arAuth.mfa.recoveryUsed, 'remaining', 9))).toBeVisible();
    await page.getByRole('button', { name: arAuth.mfa.recoveryUsed.continue }).click();
    await expect(page.getByRole('heading', { level: 1, name: arMovements.entry.title })).toBeVisible();

    // The same recovery code a second time is refused, and the step stays.
    await signOut(page);
    await passwordStep(page, storekeeper);
    await page.getByRole('button', { name: arAuth.mfa.verify.useRecovery }).click();
    await page.getByLabel(arAuth.mfa.verify.recoveryCode, { exact: true }).fill(recoveryCodes[0]!);
    await page.getByRole('button', { name: arAuth.mfa.verify.submit }).click();
    await expect(page.getByRole('alert')).toHaveText(arErrors.MFA_INVALID_CODE);

    // The storekeeper lost the phone: the company's MANAGEMENT user resets it from the Users screen.
    const ownerContext = await browser.newContext(CONTEXT);
    const ownerPage = await ownerContext.newPage();
    await passwordStep(ownerPage, seeded.owner);
    await expect(ownerPage.getByRole('heading', { level: 1, name: arCommon.dashboard.title })).toBeVisible();
    await ownerPage.goto('/settings/users');
    const resetFor = interpolate(arSettings.users.mfaReset.actionFor, { name: 'MFA keeper' });
    await ownerPage.getByRole('button', { name: resetFor }).click();
    const confirm = ownerPage.getByRole('dialog', { name: interpolate(arSettings.users.mfaReset.title, { name: 'MFA keeper' }) });
    await confirm.getByRole('button', { name: arSettings.users.mfaReset.confirm }).click();
    await expect(ownerPage.getByRole('status').filter({ hasText: arSettings.users.mfaReset.done.split('{{')[0]! })).toContainText('MFA keeper');
    await expect(ownerPage.getByRole('button', { name: resetFor })).toHaveCount(0);
    await ownerContext.close();

    // Password alone again.
    await passwordStep(page, storekeeper);
    await expect(page.getByRole('heading', { level: 1, name: arMovements.entry.title })).toBeVisible();
    await context.close();
  });

  test('an enrolled user\'s device opens offline after sign-in', async ({ browser }) => {
    test.slow();
    const { offlineKeeper } = seeded;
    const { secret, step } = await enrolThroughApi(offlineKeeper);
    const context = await browser.newContext(CONTEXT);
    const page = await context.newPage();
    await signInWithCode(page, offlineKeeper, secret, nextStep(step));

    // The m5-offline sequence: the worker controls the page only after a reload, and a reload while offline then opens
    // the app from this device's snapshot, with no code asked for.
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: arMovements.entry.title })).toBeVisible();
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.getByRole('heading', { level: 1, name: arMovements.entry.title })).toBeVisible();
      await expect(page.getByRole('heading', { level: 1, name: arAuth.mfa.verify.title })).toHaveCount(0);
      await expect(page.getByRole('heading', { level: 1, name: arAuth.login.title })).toHaveCount(0);
    } finally {
      await context.setOffline(false);
      await context.close();
    }
  });
});
