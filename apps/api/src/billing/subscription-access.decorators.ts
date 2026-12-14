import { SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { Request } from 'express';

/**
 * D-049: what a route does to company data, which decides whether a READ_ONLY or CANCELLED company
 * may call it. `read` and `exempt` always pass; `write` and `export` are refused
 * `403 SUBSCRIPTION_READ_ONLY` in those states.
 */
export type SubscriptionAccess = 'read' | 'write' | 'export' | 'exempt';

export const SUBSCRIPTION_EXPORT_KEY = 'raseed:subscriptionExport';
export const ALLOW_WHEN_READ_ONLY_KEY = 'raseed:allowWhenReadOnly';
export const READ_ONLY_PER_COMMAND_KEY = 'raseed:readOnlyCheckedPerCommand';

/** A file export (PDF, Excel, CSV). Refused in READ_ONLY and CANCELLED although it is a GET (D-049, M6-j). */
export const SubscriptionExport = () => SetMetadata(SUBSCRIPTION_EXPORT_KEY, true);

/**
 * A non-GET route a read-only company may still call: a personal setting (`PATCH /me/locale`), logout, or
 * a billing route it needs to pay or cancel. Each use is listed in the route-inventory test's allowlist. On a GET it
 * changes nothing (`classifyAccess`) and only records the choice: the invoice PDF (P-b, D-131), listed in that test's
 * `FILE_ROUTES_NOT_EXPORT`.
 */
export const AllowWhenReadOnly = () => SetMetadata(ALLOW_WHEN_READ_ONLY_KEY, true);

/**
 * Exempt at the request level because the handler refuses each unit of work itself (`POST /sync/commands`:
 * every command is REJECTED `SUBSCRIPTION_READ_ONLY` and stays queued on the client).
 */
export const ReadOnlyCheckedPerCommand = () => SetMetadata(READ_ONLY_PER_COMMAND_KEY, true);

export interface AccessMarks {
  export: boolean;
  allowWhenReadOnly: boolean;
  perCommand: boolean;
}

/** The D-049 classification: GET/HEAD read unless an export; any other method write unless exempt. */
export function classifyAccess(method: string, marks: AccessMarks): SubscriptionAccess {
  const m = method.toUpperCase();
  if (m === 'GET' || m === 'HEAD') return marks.export ? 'export' : 'read';
  if (marks.allowWhenReadOnly || marks.perCommand) return 'exempt';
  return 'write';
}

/** Reads the marks from the handler, then its controller, as the guards read @Roles. */
export function marksOf(reflector: Reflector, targets: (object | ((...args: never[]) => unknown))[]): AccessMarks {
  const flag = (key: string) => reflector.getAllAndOverride<boolean | undefined>(key, targets as never) === true;
  return {
    export: flag(SUBSCRIPTION_EXPORT_KEY),
    allowWhenReadOnly: flag(ALLOW_WHEN_READ_ONLY_KEY),
    perCommand: flag(READ_ONLY_PER_COMMAND_KEY),
  };
}

/** The access class of the route the request reached. */
export function accessFor(reflector: Reflector, context: ExecutionContext): SubscriptionAccess {
  const method = context.switchToHttp().getRequest<Request>().method;
  return classifyAccess(method, marksOf(reflector, [context.getHandler(), context.getClass()]));
}
