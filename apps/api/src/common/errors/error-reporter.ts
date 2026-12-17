import * as Sentry from '@sentry/node';
import { getEnv } from '../../config/env';
import { toSafeError } from './safe-error';

/** The ids an error report may carry (M9): no body, query, header, email or name. */
export interface ErrorReportContext {
  requestId?: string;
  companyId?: string;
  userId?: string;
  route?: string;
  method?: string;
  /**
   * M18 (carry O3): what was being done, as a short code (e.g. a billing notice kind), so the reports of one seam
   * group by it. Never free text.
   */
  kind?: string;
}

/** The one seam through which an unexpected error leaves the process. */
export interface ErrorReporter {
  report(err: unknown, ctx: ErrorReportContext): void;
}

export const noopReporter: ErrorReporter = { report() {} };

export const sentryReporter: ErrorReporter = {
  report(err, ctx) {
    Sentry.withScope((scope) => {
      if (ctx.requestId) scope.setTag('requestId', ctx.requestId);
      if (ctx.companyId) scope.setTag('companyId', ctx.companyId);
      if (ctx.route) scope.setTag('route', ctx.route);
      if (ctx.method) scope.setTag('method', ctx.method);
      if (ctx.kind) scope.setTag('kind', ctx.kind);
      if (ctx.userId) scope.setUser({ id: ctx.userId });
      Sentry.captureException(toSafeError(err));
    });
  },
};

/** Sentry when `SENTRY_DSN` is set, otherwise nothing. */
export function getErrorReporter(): ErrorReporter {
  return getEnv().SENTRY_DSN ? sentryReporter : noopReporter;
}
