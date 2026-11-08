import { z } from 'zod';
import { ERROR_CODES } from '../errors';
import { LOCALES, Locale, type LocaleValue } from '../enums';

const E164 = /^\+[1-9]\d{7,14}$/;

export const localeSchema = z.enum(LOCALES as [LocaleValue, ...LocaleValue[]]);

export const emailField = z.string().trim().toLowerCase().email().max(254);
export const phoneField = z.string().trim().regex(E164, 'Phone must be E.164, e.g. +254712345678');

// 12 chars minimum: the client's storekeepers type on phones, so a long
// passphrase beats a short one with character-class rules. Capped at 128 so a
// huge body cannot be used to burn argon2 CPU.
const passwordField = z.string().min(12).max(128);

export const signupSchema = z
  .object({
    companyName: z.string().trim().min(2).max(120),
    name: z.string().trim().min(2).max(120),
    email: emailField.optional(),
    phone: phoneField.optional(),
    password: passwordField,
    locale: localeSchema.default(Locale.AR),
  })
  .refine((v) => Boolean(v.email ?? v.phone), {
    message: ERROR_CODES.CONTACT_REQUIRED,
    path: ['email'],
  });

export type SignupInput = z.infer<typeof signupSchema>;

export const loginSchema = z.object({
  /** Email or E.164 phone. Normalised to lowercase only when it looks like an email. */
  identifier: z
    .string()
    .trim()
    .min(3)
    .max(254)
    .transform((v) => (v.includes('@') ? v.toLowerCase() : v)),
  password: passwordField,
  /** Stable per-install id. Sessions are bound to one device (HANDOVER section 5). */
  deviceId: z.string().trim().min(1).max(200),
});

export type LoginInput = z.infer<typeof loginSchema>;
