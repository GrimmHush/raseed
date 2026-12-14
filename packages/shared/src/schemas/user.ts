import { z } from 'zod';
import { ERROR_CODES } from '../errors';
import { Role, type RoleValue } from '../enums';
import { emailField, localeSchema, phoneField } from './auth';

export const updateLocaleSchema = z.object({ locale: localeSchema });
export type UpdateLocaleInput = z.infer<typeof updateLocaleSchema>;

/**
 * The user part of GET /me (the company part carries `MeSubscription`). `emailVerified` (M11 Task 4, gap 9): the
 * address was proven, by a link or by the M11 backfill. False for a phone-only user and for a user a manager
 * created who never verified; only the signup owner's verification restores the 7-day trial (Ruling M11-a), so a
 * banner keys on this AND the company's trial, not on this alone.
 */
export interface MeUser {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: RoleValue;
  locale: string;
  homeProjectId: string | null;
  mustChangePassword: boolean;
  emailVerified: boolean;
  /** M14 (D-110): two-step sign-in (TOTP) is on for this user; the settings card keys on it. */
  mfaEnrolled: boolean;
  /** Controller Ruling R3: the verification banner's key. See `TrialVerification`. */
  trialVerification: TrialVerification;
}

/**
 * M11 Task 4, controller Ruling R3: GET /me `trialVerification`, what the web keys the verification banner on.
 * - `'available'`: the user is the company's signup owner, unverified, with an email; the company has never paid,
 *   is TRIALING or READ_ONLY, and creation + 7 days is still ahead, so verifying restores the 7-day trial.
 * - `'phone-only'`: the signup owner has no email and the company has never paid: 3 days, no way to extend until
 *   an SMS channel exists, paying is the way (Ruling M11-c).
 * - `null`: nothing to show (any other user, a verified owner, a company that paid, or past creation + 7 days).
 */
export const TRIAL_VERIFICATION_STATES = ['available', 'phone-only'] as const;
export type TrialVerification = (typeof TRIAL_VERIFICATION_STATES)[number] | null;

/** POST /me/verification-email: 202 with an empty body; the link goes to the user's current email. */
export type ResendVerificationResult = Record<string, never>;

const roleField = z.enum(Object.values(Role) as [RoleValue, ...RoleValue[]]);

export const createUserSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    email: emailField.optional(),
    phone: phoneField.optional(),
    role: roleField,
    homeProjectId: z.string().uuid(),
    locale: localeSchema.optional(),
  })
  .refine((v) => Boolean(v.email ?? v.phone), {
    message: ERROR_CODES.CONTACT_REQUIRED,
    path: ['email'],
  });
export type CreateUserInput = z.infer<typeof createUserSchema>;

/**
 * M16 Task 5 (audit-15 L25, Ruling M16-h): `email` and `phone` let MANAGEMENT correct ANOTHER user's contact, with the
 * normalisation the signup and createUserSchema use (`emailField`, `phoneField`). Optional, not nullable: a correction
 * replaces a contact and never removes one (CONTACT_REQUIRED stays true without re-checking it here).
 */
export const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  email: emailField.optional(),
  phone: phoneField.optional(),
  role: roleField.optional(),
  homeProjectId: z.string().uuid().optional(),
  locale: localeSchema.optional(),
  active: z.boolean().optional(),
});
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
