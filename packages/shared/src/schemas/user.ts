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
}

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

export const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  role: roleField.optional(),
  homeProjectId: z.string().uuid().optional(),
  locale: localeSchema.optional(),
  active: z.boolean().optional(),
});
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
