import { expect, type APIRequestContext, type Page } from '@playwright/test';
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };

/**
 * M8 Task 9/10: a user MANAGEMENT creates (or resets) holds a temporary password and must change it before
 * the API admits anything else (403 PASSWORD_CHANGE_REQUIRED). The seeded users of the flows are not what
 * these specs test, so their temporary password is changed through the API at once, and the flows sign
 * in with the password returned here. m1-flow.spec.ts goes through the change screen in the browser instead.
 */
export function settledPasswordFor(temporaryPassword: string): string {
  // Distinct per user (it is derived from the generated password) and well over the 12-character minimum.
  return `${temporaryPassword}-settled`;
}

export async function settleTemporaryPassword(
  api: APIRequestContext,
  email: string,
  temporaryPassword: string,
  deviceId: string,
): Promise<string> {
  const login = await api.post('/auth/login', { data: { identifier: email, password: temporaryPassword, deviceId } });
  expect(login.status(), await login.text()).toBe(200);
  const { accessToken, user } = (await login.json()) as { accessToken: string; user: { mustChangePassword: boolean } };
  expect(user.mustChangePassword).toBe(true);
  const newPassword = settledPasswordFor(temporaryPassword);
  const changed = await api.post('/auth/change-password', {
    headers: { authorization: `Bearer ${accessToken}` },
    data: { currentPassword: temporaryPassword, newPassword },
  });
  expect(changed.status(), await changed.text()).toBe(200);
  return newPassword;
}

/**
 * The forced change screen, as a user signed in with a temporary password sees it, in the user's own language: Arabic
 * unless `auth` is the catalogue of another (M17-h: a new user starts in the creating manager's language).
 */
export async function completeForcedChange(page: Page, temporaryPassword: string, auth: Pick<typeof arAuth, 'changePassword'> = arAuth): Promise<string> {
  await expect(page.getByRole('heading', { name: auth.changePassword.titleForced, level: 1 })).toBeVisible();
  const newPassword = settledPasswordFor(temporaryPassword);
  await page.getByLabel(auth.changePassword.currentForced, { exact: true }).fill(temporaryPassword);
  await page.getByLabel(auth.changePassword.new, { exact: true }).fill(newPassword);
  await page.getByLabel(auth.changePassword.confirm, { exact: true }).fill(newPassword);
  await page.getByRole('button', { name: auth.changePassword.submit, exact: true }).click();
  return newPassword;
}
