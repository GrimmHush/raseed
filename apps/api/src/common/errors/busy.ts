/** Postgres 55P03 (lock_not_available: `lock_timeout` expired), as Prisma reports a failed raw query. */
export function isLockTimeout(error: unknown): boolean {
  const meta = (error as { meta?: { code?: unknown } } | null)?.meta;
  if (meta?.code === '55P03') return true;
  const message = error instanceof Error ? error.message : '';
  return /55P03|lock timeout/i.test(message);
}

/**
 * The request ran out of time waiting its turn (M38, D-243): for a lock another one held, for a free connection, or past
 * its transaction's own limit (both Prisma P2028; its other messages are faults of ours and stay INTERNAL). A query outside
 * a transaction that gets no free connection is P2024. Nothing of it was written, and it may be sent again.
 */
export function isBusy(error: unknown): boolean {
  if (isLockTimeout(error)) return true;
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  if (code === 'P2024') return true;
  return code === 'P2028' && /Unable to start a transaction in the given time|Transaction already closed.*(timeout|expired)/is.test(String(message));
}
