import { AsyncLocalStorage } from 'node:async_hooks';
import { HttpStatus } from '@nestjs/common';
import { ERROR_CODES, type RoleValue } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import type { TenantDb } from './tenant.extension';

export interface TenantContext {
  companyId: string;
  /**
   * The signed-in user. Null only in a SYSTEM context (`systemTenantContext`): a payment webhook,
   * or a platform action applied inside the tenant (D-052, A8). A site that needs a real user calls
   * `requireUserId()`, never a non-null `!`; AuditService writes `actorId` null for a system context.
   */
  userId: string | null;
  /**
   * Null means UNRESOLVED: refresh and logout open a context before the user row
   * has been read and must not guess a role. Never treat null as any particular
   * role. Contexts built by the interceptor always carry the real role.
   */
  role: RoleValue | null;
  /** Null only for company-wide roles. See Q1 in docs/DECISIONS.md. */
  homeProjectId: string | null;
  deviceId?: string;
  requestId?: string;
  /** Client address (req.ip), so AuditService can record it without each caller remembering to. */
  ip?: string;
  /**
   * The offline command being applied (D-044, B2), set by `SyncCommandLedger.once` around the
   * command's effect. `MovementsService` stamps it on every movement row it writes.
   */
  clientCommandId?: string;
  /** Transaction-scoped, tenancy-extended client for this request. */
  db: TenantDb;
}

export const tenantStorage = new AsyncLocalStorage<TenantContext>();

export function currentTenant(): TenantContext {
  const ctx = tenantStorage.getStore();
  if (!ctx) {
    throw new DomainException(ERROR_CODES.TENANT_CONTEXT_MISSING, HttpStatus.INTERNAL_SERVER_ERROR);
  }
  return ctx;
}

export function currentTenantOrNull(): TenantContext | undefined {
  return tenantStorage.getStore();
}

/**
 * The current user's id, for a site that needs a real user (a `createdById`, `/me`, an edit request).
 * A system context has none: reaching such a site from a webhook is a bug, so it is a 500, not a guess.
 */
export function requireUserId(): string {
  const { userId } = currentTenant();
  if (userId === null) {
    throw new DomainException(ERROR_CODES.INTERNAL, HttpStatus.INTERNAL_SERVER_ERROR, { reason: 'system context has no user' });
  }
  return userId;
}

/**
 * A SYSTEM tenant context (D-052, A8): no user, no role, no home project. For work no company user
 * started, which still runs inside the tenant under RLS and the ordinary audit trail, as the app
 * role: a payment webhook, a platform admin's manual payment (Task 6). Pass to `runInTenant`.
 */
export function systemTenantContext(companyId: string, requestId?: string): Omit<TenantContext, 'db'> {
  return { companyId, userId: null, role: null, homeProjectId: null, ...(requestId ? { requestId } : {}) };
}
