import { z } from 'zod';

/** The global search (M23-b): the shortest and longest term, and how many results each of the three groups holds. */
export const GLOBAL_SEARCH_MIN = 2;
export const GLOBAL_SEARCH_MAX = 100;
export const GLOBAL_SEARCH_GROUP_LIMIT = 5;

/** `GET /search?q=`. The term is trimmed first, so two spaces around one letter is still too short. Unknown keys are dropped, as `dashboardQuerySchema` drops them. */
export const globalSearchQuerySchema = z.object({
  q: z.string().trim().min(GLOBAL_SEARCH_MIN).max(GLOBAL_SEARCH_MAX),
});
export type GlobalSearchQuery = z.infer<typeof globalSearchQuerySchema>;
