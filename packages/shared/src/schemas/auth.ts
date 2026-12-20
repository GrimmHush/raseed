import { z } from 'zod';
import { ERROR_CODES } from '../errors';
import { LOCALES, Locale, type LocaleValue } from '../enums';
import { LEGAL_VERSION_MAX } from '../legal';
import { SIGNUP_SOURCES } from '../signup-source';

const E164 = /^\+[1-9]\d{7,14}$/;

export const localeSchema = z.enum(LOCALES as [LocaleValue, ...LocaleValue[]]);

/**
 * M14-c (D-113): the one rule for a typed email or phone, used by login and by every phone that is saved
 * (`phoneField`), so a number signs in exactly as it was stored. An email (anything with `@`) is trimmed and
 * lowercased, nothing else: its dots and dashes are part of it. Anything else is a phone: spaces, dashes, dots and
 * parentheses are dropped, and a leading `00` becomes `+`. A national number (`07…`) is NOT guessed into a country:
 * there is no company at login to take one from, so it stays as typed and fails like any unknown identifier.
 */
export function normalizeLoginIdentifier(value: string): string {
  const trimmed = value.trim();
  if (trimmed.includes('@')) return trimmed.toLowerCase();
  const compact = trimmed.replace(/[\s\-.()]/g, '');
  return compact.startsWith('00') ? `+${compact.slice(2)}` : compact;
}

export const emailField = z.string().trim().toLowerCase().email().max(254);
/** E.164 after `normalizeLoginIdentifier`, so `+254 712 345 678` and `00254712345678` are saved as `+254712345678`. */
export const phoneField = z.string().transform(normalizeLoginIdentifier).pipe(z.string().regex(E164, 'Phone must be E.164, e.g. +254712345678'));

// 12 chars minimum: the client's storekeepers type on phones, so a long
// passphrase beats a short one with character-class rules. Capped at 128 so a
// huge body cannot be used to burn argon2 CPU.
export const passwordField = z.string().min(12).max(128);

/**
 * D-094: the owner who signs a company up MUST give an email (the trial is 3 days until it is verified, 7 after;
 * a phone cannot be verified). Phone stays optional alongside it. A missing or blank email is EMAIL_REQUIRED; a
 * present but malformed one keeps the format message. Staff a manager creates (user.ts) may still be phone-only.
 */
const signupEmailField = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  // Only an absent value is EMAIL_REQUIRED; any other wrong type keeps zod's own message (zod 3's `required_error`).
  z.string({ error: (issue) => (issue.input === undefined ? ERROR_CODES.EMAIL_REQUIRED : undefined) }).pipe(emailField),
);

export const signupSchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  name: z.string().trim().min(2).max(120),
  email: signupEmailField,
  phone: phoneField.optional(),
  password: passwordField,
  locale: localeSchema.default(Locale.AR),
  /**
   * M16-g, M17c (T1, C3): the owner ticked the Terms checkbox, and the version the form showed (the latest
   * `terms_versions` row, `GET /legal/terms/current`; `privacyVersion` is the same version). Optional and ignored while
   * no version is published. A boolean, not `literal(true)`, so an unticked box is the API's 422 TERMS_NOT_ACCEPTED
   * rather than a generic validation failure.
   * The shape is bounded even while nothing is published, by design: a malformed value (a non-boolean acceptTerms, an
   * empty or over-long version) is refused with 422 VALIDATION_FAILED. Only a well-formed value is ignored while off.
   */
  acceptTerms: z.boolean().optional(),
  termsVersion: z.string().trim().min(1).max(LEGAL_VERSION_MAX).optional(),
  privacyVersion: z.string().trim().min(1).max(LEGAL_VERSION_MAX).optional(),
  /** M26 (D-197): how the owner heard of Raseed. Optional; an older client does not send it. */
  signupSource: z.enum(SIGNUP_SOURCES).optional(),
});

export type SignupInput = z.infer<typeof signupSchema>;

export const loginSchema = z.object({
  /** Email or phone, through `normalizeLoginIdentifier` (M14-c): the same rule that saved the phone. */
  // abort: zod 3 made a failed check before a transform fatal (see catalog.ts).
  identifier: z.string().trim().min(3, { abort: true }).max(254, { abort: true }).transform(normalizeLoginIdentifier),
  /**
   * Only compared, never stored, so not held to `passwordField` (audit-08 item 2): a password saved before the
   * 12-character rule still signs in and gets the ordinary 401 when wrong, never a 422. 128 still caps argon2's input.
   */
  password: z.string().min(1).max(128),
  /** Stable per-install id. Sessions are bound to one device (HANDOVER section 5). */
  deviceId: z.string().trim().min(1).max(200),
});

export type LoginInput = z.infer<typeof loginSchema>;

/**
 * M8 Task 9: the signed-in user's own change (POST /auth/change-password). The current password is only
 * compared, so it is not held to `passwordField` (a hash set before the 12-character rule still matches).
 */
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: passwordField,
  })
  .strict()
  .refine((v) => v.newPassword !== v.currentPassword, {
    message: 'The new password must differ from the current one',
    path: ['newPassword'],
  });

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/**
 * M8 Task 11 (R8): POST /auth/forgot-password. Email only; the answer is 202 {} whatever the address, so the
 * form cannot tell a registered address from an unknown one.
 */
export const forgotPasswordSchema = z.object({ email: z.string().trim().toLowerCase().email().max(254) }).strict();

export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

/** M8 Task 11: POST /auth/reset-password. The token is the link's 32 random bytes, base64url (43 characters). */
export const resetPasswordSchema = z.object({ token: z.string().min(20).max(100), newPassword: passwordField }).strict();

export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

/** M11 Task 4 (Ruling M11-e): a verification link's lifetime, in hours. Single use, bound to the address it was sent to. */
export const EMAIL_VERIFICATION_LINK_HOURS = 48;

/**
 * M11 Task 4: POST /auth/verify-email. The token is the link's 32 random bytes, base64url (43 characters), as a
 * reset link's. Answers 200 `VerifyEmailResult`, or 400 VERIFICATION_TOKEN_INVALID; never a session.
 */
export const verifyEmailSchema = z.object({ token: z.string().min(20).max(100) }).strict();

export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;

/**
 * What POST /auth/verify-email answers. `trialRestored` is true only when this verification moved the signup
 * owner's trial to creation + 7 days and that end is still ahead (Ruling M11-a); false for an already-verified
 * user, a user who is not the signup owner, a company that has paid, or a verification past creation + 7 days.
 */
export interface VerifyEmailResult {
  verified: true;
  trialRestored: boolean;
}

/** M8 Task 9: what POST /users/:id/reset-password answers, once. The password is never stored in clear, logged or audited. */
export interface ResetPasswordResult {
  temporaryPassword: string;
}

// ---- M14 (O1, Ruling M14-g, D-110): optional two-step sign-in (TOTP) for tenant users ----

/**
 * The challenge token's lifetime, in seconds. `POST /auth/login` for an enrolled user answers 401
 * `{ code: 'MFA_REQUIRED', details: { mfaToken } }` (a non-2xx, so an old client fails closed); the code then goes to
 * `POST /auth/mfa/verify` within this time, once.
 */
export const MFA_TOKEN_TTL_SECONDS = 300;

/** `details` of the 401 MFA_REQUIRED that the password step answers for an enrolled user. */
export const mfaRequiredDetailsSchema = z.object({ mfaToken: z.string() }).strict();
export type MfaRequiredDetails = z.infer<typeof mfaRequiredDetailsSchema>;

const mfaTokenField = z.string().min(1).max(2048);
/** Six digits; spaces a user may type between the groups are dropped. */
export const totpCodeField = z
  .string()
  // abort: zod 3 made a failed check before a transform fatal (see catalog.ts).
  .max(16, { abort: true })
  .transform((v) => v.replace(/\s/g, ''))
  .pipe(z.string().regex(/^\d{6}$/));
/** A recovery code as printed (`xxxxx-xxxxx`); case, hyphens and spaces are ignored when it is checked. */
export const recoveryCodeField = z.string().trim().min(1).max(32);

/** `POST /auth/mfa/verify`: the challenge token and exactly one of a code and a recovery code. */
export const mfaVerifySchema = z
  .object({ mfaToken: mfaTokenField, code: totpCodeField.optional(), recoveryCode: recoveryCodeField.optional() })
  .strict()
  .refine((v) => (v.code === undefined) !== (v.recoveryCode === undefined), {
    message: 'Send exactly one of code and recoveryCode',
    path: ['code'],
  });
export type MfaVerifyInput = z.infer<typeof mfaVerifySchema>;

/** `POST /me/mfa/enroll/start` → the new secret, for the QR code (`otpauthUri`) and for typing in (`secret`, base32). */
export interface MfaEnrollStartResult {
  secret: string;
  otpauthUri: string;
}

/**
 * `POST /me/mfa/enroll/confirm`: the current password and the first code from the authenticator. The password is
 * asked so that a stolen access token alone cannot bind an attacker's authenticator to the account (D-110).
 */
export const mfaEnrollConfirmSchema = z.object({ currentPassword: z.string().min(1).max(128), code: totpCodeField }).strict();
export type MfaEnrollConfirmInput = z.infer<typeof mfaEnrollConfirmSchema>;

/** `POST /me/mfa/disable`: the current password and a current code, both. */
export const mfaDisableSchema = z.object({ currentPassword: z.string().min(1).max(128), code: totpCodeField }).strict();
export type MfaDisableInput = z.infer<typeof mfaDisableSchema>;

/** `POST /me/mfa/recovery-codes`: a current code; the earlier recovery codes stop working. */
export const mfaRecoveryCodesSchema = z.object({ code: totpCodeField }).strict();
export type MfaRecoveryCodesInput = z.infer<typeof mfaRecoveryCodesSchema>;

/** `enroll/confirm` and `recovery-codes`: ten single-use codes, shown this once and never again. */
export interface MfaRecoveryCodesResult {
  recoveryCodes: string[];
}

/** `POST /me/mfa/disable`: an empty object. */
export type MfaDisableResult = Record<string, never>;

/** `POST /users/:id/mfa/reset` (MANAGEMENT): 201 with an empty object. */
export type MfaResetResult = Record<string, never>;

/**
 * `POST /auth/mfa/verify` → 200: exactly what `POST /auth/login` answers (`accessToken`, `user`, `company`; the refresh
 * cookie is set), plus `recoveryCodesRemaining` when a recovery code was spent. `user` and `company` are typed by the
 * caller's existing login result type, which this extends.
 */
export type MfaVerifyResult<TLogin extends { accessToken: string } = { accessToken: string; user: unknown; company: unknown }> = TLogin & {
  recoveryCodesRemaining?: number;
};
