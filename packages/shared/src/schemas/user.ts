import { z } from 'zod';
import { ERROR_CODES } from '../errors';
import { Role, type RoleValue } from '../enums';
import { emailField, localeSchema, phoneField } from './auth';

export const updateLocaleSchema = z.object({ locale: localeSchema });
export type UpdateLocaleInput = z.infer<typeof updateLocaleSchema>;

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
