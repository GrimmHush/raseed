import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from './domain.exception';

/**
 * M15 (O8, D-128): the optimistic-concurrency pieces the covered saves share (items, categories, company settings,
 * projects, per-project item minimums). A save that names the `version` it loaded is written with
 * `updateMany({ where: { id, ...expectVersion(version) }, data: { ..., ...BUMP_VERSION } })`: the database decides,
 * under the row lock the UPDATE takes, whether the row still has it. A count of 0 is answered with `staleWrite(row)`.
 * A save without one (an older client, A2) is written as before and still bumps the version, so a newer client's copy
 * goes stale. Only these saves bump it: no trigger, and billing and the platform never touch it. The per-project item
 * minimum does not use BUMP_VERSION: its versions come from a sequence (M17-m, item-settings.service.ts).
 */
export const BUMP_VERSION = { version: { increment: 1 } } as const;

/** The `where` fragment that makes the write conditional on the loaded version; nothing when none was sent. */
export function expectVersion(version: number | undefined): { version?: number } {
  return version === undefined ? {} : { version };
}

/** 409 STALE_WRITE carrying the row as the route answers it now, `version` included, so the client can reload from it. */
export function staleWrite(current: object): DomainException {
  return DomainException.conflict(ERROR_CODES.STALE_WRITE, { current });
}
