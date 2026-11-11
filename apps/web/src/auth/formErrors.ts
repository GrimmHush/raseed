import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { ERROR_CODES } from '@raseed/shared';
import { ApiError } from '../api/client';

interface Issue { path: PropertyKey[]; message: string }

/** A field a server 422 named: a dotted zod path and the zod issue code. No message text is ever sent. */
export interface ServerField { path: string; code: string }

/**
 * The fields a server 422 names, or an empty list. An empty list is a real case, not an
 * oversight: a 422 raised from a database constraint instead of from zod need not name any, so
 * the caller must have a form-level message for it.
 */
export function serverFields(error: unknown): ServerField[] {
  if (!(error instanceof ApiError) || error.status !== 422) return [];
  const fields = (error.details as { fields?: unknown } | undefined)?.fields;
  if (!Array.isArray(fields)) return [];
  return fields.filter(
    (f): f is ServerField => typeof f === 'object' && f !== null && typeof f.path === 'string' && typeof f.code === 'string',
  );
}

/**
 * Turns API failures and zod issues into user-facing text by looking the stable
 * code up in errors.json. Messages from the API are never displayed.
 */
export function useErrorText() {
  const { t, i18n } = useTranslation('errors');

  /** Unknown codes degrade to the generic message rather than showing a raw key. */
  const forCode = useCallback(
    (code: string) => (i18n.exists(`errors:${code}`) ? t(code) : t(ERROR_CODES.INTERNAL)),
    [t, i18n],
  );

  const forError = useCallback(
    (error: unknown) => forCode(error instanceof ApiError ? error.code : ERROR_CODES.INTERNAL),
    [forCode],
  );

  /** First issue per field. A schema message that is itself an error code (e.g. CONTACT_REQUIRED) is used. */
  const forIssues = useCallback(
    (issues: Issue[]): Record<string, string> => {
      const out: Record<string, string> = {};
      for (const issue of issues) {
        const field = String(issue.path[0] ?? 'form');
        if (field in out) continue;
        out[field] = i18n.exists(`errors:${issue.message}`)
          ? t(issue.message)
          : t(ERROR_CODES.VALIDATION_FAILED);
      }
      return out;
    },
    [t, i18n],
  );

  return { forCode, forError, forIssues };
}
