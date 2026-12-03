import { AsyncLocalStorage } from 'node:async_hooks';
import { HttpStatus } from '@nestjs/common';
import { ERROR_CODES, type RoleValue } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import type { TenantDb } from './tenant.extension';

export interface TenantContext {
  companyId: string;
  userId: string;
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
