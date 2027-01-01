import { z } from 'zod';

/**
 * What the two questions of the item form take (M37, D-235). Here and not in `@raseed/shared`: the web sends them
 * unparsed, and every schema beside `createItemSchema` is loaded at the app's start, which has no room left.
 */
export const itemCodeQuerySchema = z.object({ categoryId: z.string().uuid() });
export type ItemCodeQuery = z.infer<typeof itemCodeQuerySchema>;

const name = z.string().trim().max(120).optional();
/** The names being given, and the item being edited, which is left out of the answer. */
export const itemSameNameQuerySchema = z.object({ nameEn: name, nameAr: name, excludeId: z.string().uuid().optional() });
export type ItemSameNameQuery = z.infer<typeof itemSameNameQuerySchema>;
