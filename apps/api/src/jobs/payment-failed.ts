import { DAY_MS } from '@raseed/shared';
import { attemptNumber } from '../billing/payments.service';
import type { ProviderTransaction } from '../billing/providers/payment-provider';
import type { TenantDb } from '../tenancy/tenant.extension';

const HOUR_MS = 3_600_000;

/**
 * M27 (D-198, plan ruling 14, fix-wave ruling 22): an attempt the provider's list shows as failed is recorded only once
 * it is this old. An M-Pesa prompt lapses in 180 s, so an hour is safe. A card checkout can still be completed on the
 * same reference after a declined card or an abandoned session, and a FAILED row releases the pay hold (a second
 * attempt could charge the payer twice), so a card attempt (or one with no method, made before M15) waits a day.
 */
export const FAILED_SETTLE_MS = HOUR_MS;
export const CARD_FAILED_SETTLE_MS = 24 * HOUR_MS;

/** The settle time for an attempt's method: an hour for MPESA, a day for CARD or an unknown method. */
export function settleMs(method: string | null): number {
  return method === 'MPESA' ? FAILED_SETTLE_MS : CARD_FAILED_SETTLE_MS;
}
/** M27 (plan ruling 15): a failure is mailed only while its outcome is younger than this. */
export const FAILED_MAIL_WINDOW_MS = 3 * DAY_MS;

/**
 * The failed and abandoned references of a provider list (`ProviderTransaction.status` FAILED), with their reason. A
 * reference the list also shows as paid or reversed is left out (fix-wave ruling 23): money moved on it.
 */
export function failedReferences(txs: readonly ProviderTransaction[]): Map<string, string | null> {
  const paid = new Set(txs.filter((tx) => tx.status === 'SUCCESS' || tx.status === 'REVERSED').map((tx) => tx.reference));
  const failed = new Map<string, string | null>();
  for (const tx of txs) {
    if (tx.status === 'FAILED' && !paid.has(tx.reference) && !failed.has(tx.reference)) failed.set(tx.reference, tx.reason);
  }
  return failed;
}

/** An attempt as `attemptsToRecord` judges it. */
export interface UnresolvedAttempt {
  providerRef: string;
  createdAt: Date;
  /** MPESA, CARD, or null for an attempt made before M15. */
  method: string | null;
  /** The attempt already has a `payment_attempt_outcomes` row. */
  hasOutcome: boolean;
  /** Its invoice is still OPEN. */
  invoiceOpen: boolean;
}

/**
 * M27 (plan ruling 14): the attempts to record as FAILED from the provider's list. Pure. An attempt with no outcome yet,
 * at least `settleMs(method)` old, on an OPEN invoice, whose reference the list shows as failed.
 */
export function attemptsToRecord(
  attempts: readonly UnresolvedAttempt[],
  failed: ReadonlyMap<string, string | null>,
  now: Date,
): { providerRef: string; reason: string | null }[] {
  return attempts
    .filter((a) => !a.hasOutcome && a.invoiceOpen && now.getTime() - a.createdAt.getTime() >= settleMs(a.method) && failed.has(a.providerRef))
    .map((a) => ({ providerRef: a.providerRef, reason: failed.get(a.providerRef) ?? null }));
}

/** A recorded failure as `failuresToMail` judges it. */
export interface RecordedFailure {
  attemptId: string;
  providerRef: string;
  invoiceId: string;
  source: string;
  recordedAt: Date;
  invoiceOpen: boolean;
}

/**
 * M27 (plan rulings 13 and 15): the attempt ids whose failure is mailed now. Pure. Not a refusal the payer read on screen
 * (`INITIATE`); recorded less than FAILED_MAIL_WINDOW_MS ago; the invoice still OPEN; and the attempt is its invoice's
 * newest (`newestRef`, by attempt number), so a failure followed by another attempt is not mailed.
 */
export function failuresToMail(failures: readonly RecordedFailure[], newestRef: ReadonlyMap<string, string>, now: Date): string[] {
  return failures
    .filter(
      (f) =>
        f.source !== 'INITIATE' &&
        now.getTime() - f.recordedAt.getTime() < FAILED_MAIL_WINDOW_MS &&
        f.invoiceOpen &&
        newestRef.get(f.invoiceId) === f.providerRef,
    )
    .map((f) => f.attemptId);
}

/**
 * The company's attempts the provider's `failed` references name (in the caller's tenant transaction, RLS), as
 * `attemptsToRecord` reads them.
 */
export async function unresolvedAttempts(db: TenantDb, failed: ReadonlyMap<string, string | null>): Promise<UnresolvedAttempt[]> {
  if (failed.size === 0) return [];
  const rows = await db.paymentAttempt.findMany({
    where: { providerRef: { in: [...failed.keys()] } },
    select: { providerRef: true, createdAt: true, method: true, outcomes: { select: { attemptId: true } }, invoice: { select: { status: true } } },
  });
  return rows.map((r) => ({ providerRef: r.providerRef, createdAt: r.createdAt, method: r.method, hasOutcome: r.outcomes.length > 0, invoiceOpen: r.invoice.status === 'OPEN' }));
}

/** The attempt ids whose failure is mailed now (`failuresToMail`), read in the caller's tenant transaction (RLS). */
export async function mailableFailures(db: TenantDb, now: Date): Promise<Set<string>> {
  const outcomes = await db.paymentAttemptOutcome.findMany({
    where: { outcome: 'FAILED', source: { not: 'INITIATE' }, recordedAt: { gt: new Date(now.getTime() - FAILED_MAIL_WINDOW_MS) } },
    select: { attemptId: true, source: true, recordedAt: true, attempt: { select: { providerRef: true, invoiceId: true, invoice: { select: { status: true } } } } },
  });
  if (outcomes.length === 0) return new Set();
  const invoiceIds = [...new Set(outcomes.map((o) => o.attempt.invoiceId))];
  const attempts = await db.paymentAttempt.findMany({ where: { invoiceId: { in: invoiceIds } }, select: { invoiceId: true, providerRef: true } });
  const newestRef = new Map<string, string>();
  for (const a of attempts) {
    const seen = newestRef.get(a.invoiceId);
    if (seen === undefined || attemptNumber(a.providerRef) > attemptNumber(seen)) newestRef.set(a.invoiceId, a.providerRef);
  }
  const failures = outcomes.map((o) => ({
    attemptId: o.attemptId,
    providerRef: o.attempt.providerRef,
    invoiceId: o.attempt.invoiceId,
    source: o.source,
    recordedAt: o.recordedAt,
    invoiceOpen: o.attempt.invoice.status === 'OPEN',
  }));
  return new Set(failuresToMail(failures, newestRef, now));
}
