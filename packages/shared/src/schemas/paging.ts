import { z } from 'zod';

/** The most rows one opt-in page may ask for (M15 Task 13, D-129). */
export const PAGE_LIMIT_MAX = 100;
/** The page size when only a `cursor` is sent. */
export const PAGE_LIMIT_DEFAULT = 50;

/**
 * M15 Task 13 (C12, A2, D-129): opt-in keyset paging for `GET /platform/companies`, `GET /assets` and
 * `GET /billing/invoices`. Both keys are optional and carry NO default: a request with neither gets the endpoint's
 * old answer byte for byte (old clients and the offline cache read it), and `pageSize` says which answer to give.
 * Not strict: these routes ignored unknown query keys before paging existed and still do.
 */
export const pageQuerySchema = z.object({
  /**
   * Opaque; the service decodes and validates it (a malformed one is 422 VALIDATION_FAILED on `cursor`). Room for an
   * asset page's `(name, id)` key: a 120-character name, JSON-escaped and base64url-encoded, stays under 2048.
   */
  cursor: z.string().min(1).max(2048).optional(),
  limit: z.coerce.number().int().min(1).max(PAGE_LIMIT_MAX).optional(),
});
export type PageQuery = z.infer<typeof pageQuerySchema>;

/** The page size the query asks for, or null when it sends neither key (the unpaged, old answer). */
export function pageSize(query: PageQuery): number | null {
  if (query.limit !== undefined) return query.limit;
  return query.cursor !== undefined ? PAGE_LIMIT_DEFAULT : null;
}

/** `null` on the last page. */
export const nextCursorSchema = z.string().min(1).nullable();
