/**
 * Whether a failed tenant transaction died of a Postgres deadlock (40P01), as Prisma reports it from an interactive
 * transaction: P2034 ("write conflict or a deadlock") from a model query, P2010 with `meta.code` 40P01 from a raw
 * query (`EntitlementsService.lockCompany` is one), or the SQLSTATE in the message. P2034 also covers a
 * serialization failure; no transaction runs above READ COMMITTED (D-132), so that is a deadlock in practice.
 *
 * The only reader is `PrismaService.runInTenant`'s `retryOnDeadlock` (M17-n), which re-runs the whole transaction.
 */
export function isDeadlock(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'P2034' || code === '40P01') return true;
  if ((error as { meta?: { code?: unknown } } | null)?.meta?.code === '40P01') return true;
  const message = error instanceof Error ? error.message : '';
  return /40P01|deadlock detected/i.test(message);
}
