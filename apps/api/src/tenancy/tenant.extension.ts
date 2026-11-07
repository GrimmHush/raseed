import { HttpStatus } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { TENANT_MODELS } from './tenant-models';

/** Operations whose `where` accepts arbitrary filters. */
const FILTERED_OPS = new Set([
  'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy',
  'updateMany', 'deleteMany',
]);

/**
 * Operations whose `where` accepts ONLY unique fields. Prisma rejects an extra
 * key there, so these cannot be rewritten; Postgres RLS is what scopes them,
 * and a cross-tenant hit matches zero rows (P2025).
 */
const UNIQUE_OPS = new Set(['findUnique', 'findUniqueOrThrow', 'update', 'delete']);

type AnyArgs = Record<string, unknown> | undefined;

function withCompany(data: unknown, column: string, companyId: string): unknown {
  if (Array.isArray(data)) return data.map((row) => withCompany(row, column, companyId));
  if (data && typeof data === 'object') return { ...(data as object), [column]: companyId };
  return { [column]: companyId };
}

/**
 * Pure argument rewriter, extracted so it is unit-testable without a database.
 * The extension below is a thin wrapper over it.
 */
export function buildTenantArgs(
  model: string,
  operation: string,
  args: AnyArgs,
  companyId: string,
): AnyArgs {
  const column = TENANT_MODELS[model];
  if (!column) return args;

  if (FILTERED_OPS.has(operation)) {
    const where = (args?.['where'] ?? {}) as Record<string, unknown>;
    // Spread first, then the column, so a caller-supplied companyId is
    // overridden rather than honoured.
    return { ...args, where: { ...where, [column]: companyId } };
  }

  if (operation === 'create' || operation === 'createMany' || operation === 'createManyAndReturn') {
    return { ...args, data: withCompany(args?.['data'], column, companyId) };
  }

  if (operation === 'upsert') {
    return { ...args, create: withCompany(args?.['create'], column, companyId) };
  }

  if (UNIQUE_OPS.has(operation)) return args;

  return args;
}

/**
 * Takes a full PrismaClient, not a TransactionClient: an interactive
 * transaction's client has no $extends at runtime. To scope a transaction,
 * extend the base client first and open the transaction on the result --
 * Prisma applies the extension to the transaction client it hands back.
 */
export function applyTenantExtension(client: PrismaClient, companyId: string) {
  return client.$extends({
    name: 'tenancy',
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          if (TENANT_MODELS[model] && !companyId) {
            throw new DomainException(
              ERROR_CODES.TENANT_CONTEXT_MISSING,
              HttpStatus.INTERNAL_SERVER_ERROR,
              { model, operation },
            );
          }
          return query(buildTenantArgs(model, operation, args as AnyArgs, companyId) as typeof args);
        },
      },
    },
  });
}

export type TenantDb = ReturnType<typeof applyTenantExtension>;
