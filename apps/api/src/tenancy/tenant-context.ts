import { AsyncLocalStorage } from 'node:async_hooks';
import { HttpStatus } from '@nestjs/common';
import { ERROR_CODES, type RoleValue } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import type { TenantDb } from './tenant.extension';

export interface TenantContext {
  companyId: string;
  userId: string;
  role: RoleValue;
  /** Null only for company-wide roles. See Q1 in docs/DECISIONS.md. */
  homeProjectId: string | null;
  deviceId?: string;
  requestId?: string;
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
