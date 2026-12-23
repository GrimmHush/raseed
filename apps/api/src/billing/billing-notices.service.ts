import { Injectable, Logger } from '@nestjs/common';
import type { PlanPrice } from '@prisma/client';
import { addInterval, dayInZone, DEFAULT_TIMEZONE, formatInvoiceNumber, resolveSubscription, type BillingIntervalValue } from '@raseed/shared';
import { parseMaintenanceKey } from '../me/maintenance';
import { zonedStamp } from '../reports/zoned-stamp';
import { LegalVersionsProvider } from '../auth/legal-versions';
import { Clock } from '../common/clock';
import { getEnv } from '../config/env';
import { getErrorReporter } from '../common/errors/error-reporter';
import { safeTrace } from '../common/errors/safe-error';
import { isRetryableSend, type EmailMessage, type EmailProvider } from '../email/email-provider';
import { EmailRegistry } from '../email/email.registry';
import type { EmailContent, PriceChangeFacts } from '../email/templates';
import {
  cancellationEmail,
  cardFailedEmail,
  cardRenewalEmail,
  graceDayEmail,
  maintenanceEmail,
  paymentFailedEmail,
  paymentReceivedEmail,
  priceChangeEmail,
  readOnlyEmail,
  renewalDueEmail,
  termsChangeEmail,
  trialEndingEmail,
} from '../email/templates';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant, systemTenantContext } from '../tenancy/tenant-context';
import type { TenantDb } from '../tenancy/tenant.extension';
import { cardRenewal } from './card-renewal';
import { sentPriceNotices } from './plan-prices.service';
import { companyEffectiveFrom, resolvePriceDetailed, sortPriceRows } from './pricing';

/**
 * The reminder kinds O6 caps at one per company per company-zone day (`capDay`, the partial unique index
 * `billing_notices_one_capped_a_day`), highest priority first: a run reserves at most one of them.
 */
export const CAPPED_KINDS = ['READ_ONLY', 'GRACE_DAY', 'RENEWAL_DUE_1', 'TRIAL_ENDING', 'RENEWAL_DUE_7'] as const;
export type CappedKind = (typeof CAPPED_KINDS)[number];
/**
 * The kinds exempt from the cap (O4, P-a; M17-l: TERMS_CHANGE; M27, D-198: MAINTENANCE and PAYMENT_FAILED): `capDay`
 * null. A failed send of one of these is retried: PRICE_CHANGE and PAYMENT_RECEIVED by the billing sweep's stale rule,
 * TERMS_CHANGE by the `terms-notice` job, MAINTENANCE and PAYMENT_FAILED by the billing sweep while still true
 * (billing-sweep.ts).
 */
export const EXEMPT_KINDS = ['PRICE_CHANGE', 'PAYMENT_RECEIVED', 'TERMS_CHANGE', 'MAINTENANCE', 'PAYMENT_FAILED'] as const;
export type BillingNoticeKind = CappedKind | (typeof EXEMPT_KINDS)[number];
/** The exempt kinds the billing sweep's stale rule retries (a price notice still needed; a receipt whose payment exists). */
export const SWEEP_RETRIED_KINDS = ['PRICE_CHANGE', 'PAYMENT_RECEIVED'] as const satisfies readonly BillingNoticeKind[];

const isExemptKind = (kind: string): boolean => (EXEMPT_KINDS as readonly string[]).includes(kind);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** FR-M3: the pause before retrying a send refused with 429 or 5xx: its Retry-After, else 1 s, at most 2 s. */
export const SEND_RETRY_DEFAULT_MS = 1_000;
export const SEND_RETRY_MAX_MS = 2_000;

/** An exempt notice reserved this long ago and still unsent is sent again by the next sweep. */
export const NOTICE_RETRY_MS = 60 * 60_000;

/** One sent-log row to reserve (`billing_notices`, Task 1's table). */
export interface NoticeReservation {
  kind: BillingNoticeKind;
  key: string;
  /** The company-zone day (YYYY-MM-DD) for a capped kind; null for an exempt one. */
  capDay: string | null;
  planPriceId?: string | null;
}

/** What one delivery did, per notice: the recipients it reached, or null when nothing was marked sent. */
export type DeliveryResult = Map<string, number | null>;

/**
 * What a notice failure is reported as (ErrorReportContext.kind, M18 carry O3): a notice row's kind, the cancellation
 * email (no row, M18-g), or `delivery` when the failure came before the rows were read.
 */
export type NoticeFailureKind = BillingNoticeKind | 'CANCELLATION' | 'delivery';

/** A notice ready to send: its row id, kind, the email for one locale, and its own recipients when not the managers. */
interface Prepared {
  id: string;
  kind: BillingNoticeKind;
  content: (locale: string) => EmailContent;
  /** M27 (D-198, plan ruling 4): MAINTENANCE goes to every active user with an email; the rest to `managerRecipients`. */
  recipients?: Recipient[];
}

/** One recipient: an active MANAGEMENT user with an email. */
export interface Recipient {
  id: string;
  email: string;
  locale: string;
}

/**
 * The recipients of a company-wide billing email (O6; the lockout email is the precedent): every active MANAGEMENT user
 * with an email, each with their own `users.locale`, in id order. The one query for it (`prepare`, `prepareCancellation`).
 */
export async function managerRecipients(db: TenantDb): Promise<Recipient[]> {
  const users = await db.user.findMany({
    where: { role: 'MANAGEMENT', active: true, email: { not: null } },
    select: { id: true, email: true, locale: true },
    orderBy: { id: 'asc' },
  });
  return users.filter((u): u is Recipient => u.email !== null);
}

/**
 * M27 (D-198, plan ruling 4): the recipients of a maintenance email: every active user with an email, whatever the role
 * and whether verified, each with their own `users.locale`, in id order.
 */
export async function everyoneRecipients(db: TenantDb): Promise<Recipient[]> {
  const users = await db.user.findMany({
    where: { active: true, email: { not: null } },
    select: { id: true, email: true, locale: true },
    orderBy: { id: 'asc' },
  });
  return users.filter((u): u is Recipient => u.email !== null);
}

/** M18 (D-168): the most cancellation emails in flight at once; the cancel's answer waits for them. */
export const CANCELLATION_SEND_CONCURRENCY = 2;

/** M17c (c1, M5): a FAILED terms send is retried at most this many times (so at most 4 attempts per manager and version). */
export const TERMS_SEND_MAX_RETRIES = 3;
/** M17c (c1, M5): a retry waits at least this long after the previous attempt; a PENDING row this old with no message id counts as failed. */
export const TERMS_SEND_RETRY_MS = 60 * 60_000;

/**
 * M15 (O4, O6, C20, A1, A4, P-a, P-g, D-125): the billing email sent-log and its delivery.
 *
 * Every billing email is RESERVED first: `INSERT … ON CONFLICT DO NOTHING RETURNING id` in the company's tenant
 * transaction (`reserve`), so two concurrent runs, or a 6-hourly cron, send each at most once: only the transaction whose
 * insert returned the id sends it. The reserving transaction commits; `deliver` then reads what to send in a short
 * read-only transaction, sends outside any transaction (no lock is held while the provider answers), and stamps
 * `sentAt` and `recipients` in a second short transaction. Those two columns are all raseed_app may UPDATE.
 *
 * Recipients: every active MANAGEMENT user with an email, each in their own `users.locale` (O6; the lockout email is
 * the precedent); a MAINTENANCE notice goes to every active user with an email (M27, `everyoneRecipients`). Zero
 * recipients stamps `sentAt` with `recipients = 0` and logs a warning (P-g: a price notice then
 * counts as sent, so the rise applies 30 days later). No email provider configured (FR-I2) stamps only the capped
 * reminders that way; a PRICE_CHANGE or PAYMENT_RECEIVED stays unsent and is retried, so a rise waits for a real
 * notice. A send refused with 429 or a 5xx is retried once after a short pause (FR-M3). If at least one recipient was
 * reached the notice is sent (`recipients` = how many); if every send failed nothing is stamped: a capped reminder is
 * then never retried (at most once), an exempt one is sent again by the sweep after NOTICE_RETRY_MS. One capped reminder
 * is retried too: the failed-renewal GRACE_DAY of a card subscription, sent once per grace period (D-208).
 */
@Injectable()
export class BillingNoticesService {
  private readonly logger = new Logger('BillingNotices');

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly email: EmailRegistry,
    private readonly legal: LegalVersionsProvider,
  ) {}

  /**
   * FR-M3: one send, retried once when the provider answered 429 or a 5xx, after its `Retry-After` (default 1 s,
   * never more than 2 s). Anything else, or a second refusal, rejects.
   */
  private async sendWithRetry(provider: EmailProvider, msg: EmailMessage): Promise<{ id: string | null }> {
    let answer: { id: string | null } | void;
    try {
      answer = await provider.send(msg);
    } catch (err) {
      if (!isRetryableSend(err)) throw err;
      await this.retryPause(Math.min(err.retryAfterMs ?? SEND_RETRY_DEFAULT_MS, SEND_RETRY_MAX_MS));
      answer = await provider.send(msg);
    }
    return { id: answer?.id ?? null };
  }

  /**
   * M17c (C4): the send result of one manager's terms email, stamped right after the send (so the provider's delivery
   * webhook, which looks the row up by message id, rarely arrives first): SENT with the provider's message id, or
   * FAILED. A row already SENT is never moved back. A failure here is logged and does not stop the other sends.
   */
  private async stampTermsSend(companyId: string, requestId: string | undefined, userId: string, version: string, sent: { id: string | null } | null): Promise<void> {
    try {
      await this.prisma.runInTenant(systemTenantContext(companyId, requestId), (db) =>
        db.termsEmailSend.updateMany({
          where: { userId, version, sendStatus: { not: 'SENT' } },
          data: sent ? { sendStatus: 'SENT', providerMessageId: sent.id } : { sendStatus: 'FAILED' },
        }),
      );
    } catch (err) {
      this.failed(companyId, 'TERMS_CHANGE', `TERMS_CHANGE send log version=${version}`, err, requestId);
    }
  }

  /** Whether an email provider is configured (FR-I2): without one, the terms-notice job claims nothing. */
  canSend(): boolean {
    return this.email.provider() !== null;
  }

  /**
   * M17c (T3, C4; controller ruling c1, review M5): in the caller's tenant transaction (the terms-notice job), claims the
   * managers to send `version`'s notice to on this run, and answers them. A manager is claimed when they are an active
   * MANAGEMENT user with an email and either:
   * - has no `terms_email_sends` row for the version (a new row: PENDING, attempt 1, `noticeId`); a manager added after
   *   the first send is claimed on the next run; or
   * - has a row that is not SENT, was last tried at least TERMS_SEND_RETRY_MS ago, has been tried at most
   *   TERMS_SEND_MAX_RETRIES times, and is FAILED or PENDING with no message id (a send whose outcome was lost counts as
   *   failed). The claim raises `attempts`, stamps `lastAttemptAt` and sets PENDING.
   * Both are single statements (INSERT … ON CONFLICT DO NOTHING RETURNING, UPDATE … WHERE <the rule> RETURNING), so two
   * overlapping runs never claim the same manager twice: the second blocks on the row and its re-checked WHERE (or the
   * conflict) leaves it out. The sends happen after the transaction commits (`deliverTerms`).
   */
  async claimTermsSends(noticeId: string, version: string): Promise<Recipient[]> {
    const { db, companyId } = currentTenant();
    const now = this.clock.now();
    const before = new Date(now.getTime() - TERMS_SEND_RETRY_MS);
    const fresh = await db.$queryRaw<{ userId: string }[]>`
      INSERT INTO "terms_email_sends" ("id", "companyId", "noticeId", "userId", "version", "locale", "attempts", "lastAttemptAt", "createdAt")
      SELECT gen_random_uuid(), ${companyId}::uuid, ${noticeId}::uuid, u."id", ${version}, CASE WHEN u."locale" = 'en' THEN 'en' ELSE 'ar' END, 1, ${now}::timestamptz, ${now}::timestamptz
      FROM "users" u
      WHERE u."role" = 'MANAGEMENT' AND u."active" AND u."email" IS NOT NULL
      ON CONFLICT ("userId", "version") DO NOTHING
      RETURNING "userId"`;
    const retried = await db.$queryRaw<{ userId: string }[]>`
      UPDATE "terms_email_sends" s
      SET "attempts" = s."attempts" + 1, "lastAttemptAt" = ${now}::timestamptz, "sendStatus" = 'PENDING'
      WHERE s."version" = ${version}
        AND s."sendStatus" <> 'SENT'
        AND (s."sendStatus" = 'FAILED' OR s."providerMessageId" IS NULL)
        AND s."attempts" <= ${TERMS_SEND_MAX_RETRIES}
        AND s."lastAttemptAt" <= ${before}::timestamptz
        AND s."userId" IN (SELECT u."id" FROM "users" u WHERE u."role" = 'MANAGEMENT' AND u."active" AND u."email" IS NOT NULL)
      RETURNING s."userId"`;
    const claimed = new Set([...fresh, ...retried].map((r) => r.userId));
    if (claimed.size === 0) return [];
    const users = await db.user.findMany({ where: { id: { in: [...claimed] } }, select: { id: true, email: true, locale: true }, orderBy: { id: 'asc' } });
    return users.filter((u): u is Recipient => u.email !== null);
  }

  /**
   * M17c (T3, C4): sends `version`'s terms notice to the managers `claimTermsSends` claimed, after the claiming
   * transaction committed. Each send is stamped right after it (`stampTermsSend`): SENT with the provider's message id, or
   * FAILED, so the delivery webhook rarely arrives before the id is stored. The company's TERMS_CHANGE `billing_notices`
   * row is stamped `sentAt`/`recipients` the first time a manager is reached. With no provider, or the version gone,
   * every claimed row is FAILED (retried by the rule above). Never throws.
   */
  async deliverTerms(companyId: string, noticeId: string, version: string, recipients: readonly Recipient[], requestId?: string): Promise<void> {
    try {
      const sentAt = this.clock.now();
      const row = await this.legal.find(version);
      const provider = this.email.provider();
      const company = await this.prisma.runInTenant(systemTenantContext(companyId, requestId), (db) => db.company.findFirst({ select: { timezone: true } }));
      let reached = 0;
      let lastError: unknown = null;
      for (const r of recipients) {
        let sent: { id: string | null } | null = null;
        if (row && provider && company) {
          const link = `${getEnv().PUBLIC_WEB_URL.replace(/\/+$/, '')}/terms/${encodeURIComponent(row.version)}`;
          const content = termsChangeEmail(r.locale, {
            effectiveOn: dayInZone(row.effectiveAt, company.timezone),
            material: row.isMaterial,
            summary: r.locale === 'en' ? row.summaryEn : row.summaryAr,
            link,
          });
          try {
            sent = await this.sendWithRetry(provider, { to: r.email, ...content, idempotencyKey: `terms-notice/${version}/${r.id}/${sentAt.toISOString()}` });
            reached += 1;
          } catch (err) {
            lastError = err;
          }
        }
        await this.stampTermsSend(companyId, requestId, r.id, version, sent);
      }
      if (lastError) this.failed(companyId, 'TERMS_CHANGE', `TERMS_CHANGE version=${version}`, lastError, requestId, lastError instanceof Error ? lastError.name : 'error');
      if (reached > 0) {
        await this.prisma.runInTenant(systemTenantContext(companyId, requestId), (db) =>
          db.billingNotice.updateMany({ where: { id: noticeId, sentAt: null }, data: { sentAt, recipients: reached } }),
        );
      }
      this.logger.log(`terms notice company=${companyId} version=${version} claimed=${recipients.length} reached=${reached}`);
    } catch (err) {
      this.failed(companyId, 'TERMS_CHANGE', `TERMS_CHANGE delivery version=${version}`, err, requestId);
    }
  }

  /** FR-M3: the pause before the one retry of a refused send; replaced in tests. */
  retryPause(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Reserves one notice in the caller's tenant transaction. The id when this call reserved it, null when the row
   * already exists or the company already has a capped notice that day. No conflict target: both unique indexes
   * (company, kind, key) and the partial (company, capDay) must answer "nothing", never 23505. `reservedAt` is the
   * app's clock, which the retry rule compares with.
   */
  async reserve(n: NoticeReservation): Promise<string | null> {
    const { db, companyId } = currentTenant();
    const rows = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "billing_notices" ("id", "companyId", "kind", "key", "capDay", "planPriceId", "reservedAt")
      VALUES (gen_random_uuid(), ${companyId}::uuid, ${n.kind}, ${n.key}, ${n.capDay}::date, ${n.planPriceId ?? null}::uuid, ${this.clock.now()}::timestamptz)
      ON CONFLICT DO NOTHING
      RETURNING "id"`;
    return rows[0]?.id ?? null;
  }

  /** C20 (P-a): the receipt of an APPLIED payment, reserved inside `BillingService.applyPayment`'s transaction. */
  reserveReceipt(paymentId: string): Promise<string | null> {
    return this.reserve({ kind: 'PAYMENT_RECEIVED', key: paymentId, capDay: null });
  }

  /**
   * After the payment's transaction committed: sends the receipt of `paymentId` if it is reserved and unsent. Only the
   * caller that applied the payment calls it (a replay answers DUPLICATE and does not), so it cannot race another
   * sender; a lost send is retried by the sweep after NOTICE_RETRY_MS. Never throws.
   */
  async sendReceipt(companyId: string, paymentId: string, requestId?: string): Promise<void> {
    await this.sendReceipts(companyId, { key: paymentId }, requestId);
  }

  /** As `sendReceipt`, for the payments of one invoice (a setup fee, whose payment id the caller is not given). */
  async sendInvoiceReceipt(companyId: string, invoiceId: string, requestId?: string): Promise<void> {
    await this.sendReceipts(companyId, { invoiceId }, requestId);
  }

  private async sendReceipts(companyId: string, by: { key: string } | { invoiceId: string }, requestId?: string): Promise<void> {
    try {
      const ids = await this.prisma.runInTenant(systemTenantContext(companyId, requestId), async (db) => {
        const keys = 'key' in by ? [by.key] : (await db.payment.findMany({ where: { invoiceId: by.invoiceId }, select: { id: true } })).map((p) => p.id);
        if (keys.length === 0) return [];
        const rows = await db.billingNotice.findMany({ where: { kind: 'PAYMENT_RECEIVED', key: { in: keys }, sentAt: null }, select: { id: true } });
        return rows.map((r) => r.id);
      });
      if (ids.length > 0) await this.deliver(companyId, ids, requestId);
    } catch (err) {
      this.failed(companyId, 'PAYMENT_RECEIVED', 'receipt', err, requestId);
    }
  }

  /**
   * Sends the reserved notices `ids` of one company and stamps them (see the class comment). Called after the reserving
   * transaction committed, never inside one. `sentAt` is fixed before anything is sent, a PRICE_CHANGE's "reaches you
   * on" date is computed from that exact instant, and that instant is what is written. Never throws.
   */
  async deliver(companyId: string, ids: readonly string[], requestId?: string): Promise<DeliveryResult> {
    const result: DeliveryResult = new Map();
    try {
      const sentAt = this.clock.now();
      const read = await this.prisma.runInTenant(systemTenantContext(companyId, requestId), (db) => this.prepare(db, ids, sentAt));
      if (read.notices.length === 0) return result;

      const provider = this.email.provider();
      const outcome = new Map<string, number | null>();
      if (!provider) {
        // FR-I2: nothing can be sent. A capped reminder is at most once either way, so it counts as sent with 0
        // recipients; a price notice or a receipt stays unsent and is retried by the sweep, so a rise slides until its
        // notice really goes out. P-g (no MANAGEMENT email) is decided only once a provider exists. A warning, not a
        // Sentry event: this repeats every sweep while the provider is missing.
        this.logger.warn(`billing notices not sent company=${companyId} reason=no email provider kinds=${read.notices.map((n) => n.kind).join(',')}`);
        for (const n of read.notices) outcome.set(n.id, isExemptKind(n.kind) ? null : 0);
      } else {
        for (const n of read.notices) {
          // M27: a notice may name its own recipients (MAINTENANCE); every other kind goes to the managers.
          const recipients = n.recipients ?? read.recipients;
          if (recipients.length === 0) {
            this.logger.warn(`billing notices with no recipient company=${companyId} reason=no active ${n.recipients ? 'user' : 'MANAGEMENT user'} with an email kinds=${n.kind}`);
            outcome.set(n.id, 0);
            continue;
          }
          let reached = 0;
          let lastError: unknown = null;
          for (const r of recipients) {
            try {
              // N3: one key per notice, recipient and delivery (sentAt), shared by the retry inside this call only; a
              // later sweep's attempt builds new content (its own sentAt) and so gets its own key.
              const idempotencyKey = `billing-notice/${n.id}/${r.email}/${sentAt.toISOString()}`;
              await this.sendWithRetry(provider, { to: r.email, ...n.content(r.locale), idempotencyKey });
              reached += 1;
            } catch (err) {
              lastError = err;
            }
          }
          if (reached === 0) {
            // Nothing stamped: an exempt kind is retried by the sweep after NOTICE_RETRY_MS, a capped one never.
            // A send failure: the error class only (M16-i), a provider's message may quote the recipient address.
            this.failed(companyId, n.kind, `${n.kind} notice=${n.id}`, lastError, requestId, lastError instanceof Error ? lastError.name : 'error');
            outcome.set(n.id, null);
          } else {
            if (lastError) this.logger.warn(`billing notice partly sent company=${companyId} kind=${n.kind} notice=${n.id} reached=${reached} of=${recipients.length}`);
            outcome.set(n.id, reached);
          }
        }
      }

      await this.prisma.runInTenant(systemTenantContext(companyId, requestId), async (db) => {
        for (const [id, recipients] of outcome) {
          if (recipients === null) continue;
          await db.billingNotice.updateMany({ where: { id, sentAt: null }, data: { sentAt, recipients } });
        }
      });
      for (const n of read.notices) {
        const recipients = outcome.get(n.id) ?? null;
        result.set(n.id, recipients);
        if (recipients !== null) this.logger.log(`billing notice sent company=${companyId} kind=${n.kind} notice=${n.id} recipients=${recipients}`);
      }
    } catch (err) {
      this.failed(companyId, 'delivery', 'delivery', err, requestId);
    }
    return result;
  }

  /** The unsent notices among `ids`, each with its email per locale, and the recipients; one read-only transaction. */
  private async prepare(db: TenantDb, ids: readonly string[], sentAt: Date): Promise<{ notices: Prepared[]; recipients: Recipient[] }> {
    const rows = await db.billingNotice.findMany({ where: { id: { in: [...ids] }, sentAt: null }, orderBy: { reservedAt: 'asc' } });
    if (rows.length === 0) return { notices: [], recipients: [] };
    const company = await db.company.findFirst({ select: { timezone: true, createdAt: true } });
    const sub = await db.subscription.findFirst({
      select: { planId: true, interval: true, status: true, trialEndsAt: true, periodEndsAt: true, graceEndsAt: true, cancelsAt: true },
    });
    const recipients = await managerRecipients(db);
    if (!company) return { notices: [], recipients: [] };
    // The effective status at the send (D-048): the stored one may lag for a company nobody opened.
    const effective = sub ? { ...sub, ...resolveSubscription(sub, sentAt) } : null;
    const tz = company.timezone;
    const day = (d: Date) => dayInZone(d, tz);

    const notices: Prepared[] = [];
    for (const row of rows) {
      const at = new Date(row.key);
      switch (row.kind) {
        case 'TRIAL_ENDING':
          notices.push({ id: row.id, kind: row.kind, content: (l) => trialEndingEmail(l, { endsOn: day(at) }) });
          break;
        case 'RENEWAL_DUE_7':
        case 'RENEWAL_DUE_1': {
          // M17-q: reserved before a cancel was scheduled (or before it took effect): no renewal reminder once it is.
          if (effective?.cancelsAt) {
            this.unbuildable(row, 'cancel scheduled');
            break;
          }
          // M31 (D-202): the card is charged, so nothing is asked for. Read at the send: it may have changed since.
          const renewal = await cardRenewal(db);
          if (renewal === 'ENDS' || renewal === 'FAILED' || (renewal === 'CHARGES' && row.kind === 'RENEWAL_DUE_1')) {
            this.unbuildable(row, 'the renewal is Paddle\'s');
            break;
          }
          if (renewal === 'CHARGES') {
            notices.push({ id: row.id, kind: row.kind, content: (l) => cardRenewalEmail(l, { renewsOn: day(at) }) });
            break;
          }
          const days = row.kind === 'RENEWAL_DUE_7' ? 7 : 1;
          notices.push({ id: row.id, kind: row.kind, content: (l) => renewalDueEmail(l, days, { endsOn: day(at) }) });
          break;
        }
        case 'GRACE_DAY': {
          const graceEndsAt = effective?.graceEndsAt;
          if (!graceEndsAt) {
            this.unbuildable(row, 'grace already ended');
            break;
          }
          // D-208: a card subscription is told only of a charge that failed, and how to pay that one.
          const renewal = await cardRenewal(db);
          if (renewal === 'FAILED') {
            notices.push({ id: row.id, kind: row.kind, content: (l) => cardFailedEmail(l, { readOnlyOn: day(graceEndsAt) }) });
            break;
          }
          if (renewal) {
            this.unbuildable(row, 'the renewal is Paddle\'s');
            break;
          }
          notices.push({ id: row.id, kind: row.kind, content: (l) => graceDayEmail(l, { readOnlyOn: day(graceEndsAt) }) });
          break;
        }
        case 'READ_ONLY':
          notices.push({ id: row.id, kind: row.kind, content: (l) => readOnlyEmail(l) });
          break;
        case 'PRICE_CHANGE': {
          if (!effective || !row.planPriceId) {
            this.unbuildable(row, effective ? 'price row deleted' : 'no subscription');
            break;
          }
          const facts = await this.priceChangeFacts(db, row.planPriceId, effective, company, sentAt);
          if (!facts) this.unbuildable(row, 'price row deleted');
          else {
            // M18 (owner ruling on B1, D-166): sent even while a cancel is scheduled, so a renewal paid during it is priced
            // after the 30 days like anyone's; but without the "expected renewal" date, which that company is not having.
            const reachesYouOn = effective.cancelsAt ? null : day(facts.reaches);
            notices.push({ id: row.id, kind: row.kind, content: (l) => priceChangeEmail(l, { ...facts, priceDate: day(facts.from), reachesYouOn }) });
          }
          break;
        }
        case 'PAYMENT_RECEIVED': {
          const payment = await db.payment.findFirst({ where: { id: row.key }, select: { amountKes: true, paidAt: true, invoice: { select: { number: true } } } });
          if (!payment) {
            this.unbuildable(row, 'payment missing');
            break;
          }
          const facts = { invoiceNumber: formatInvoiceNumber(payment.invoice.number), amountKes: payment.amountKes, paidAt: day(payment.paidAt) };
          notices.push({ id: row.id, kind: row.kind, content: (l) => paymentReceivedEmail(l, facts) });
          break;
        }
        case 'TERMS_CHANGE':
          // M17c (c1): sent per manager by the terms-notice job (`claimTermsSends`, `deliverTerms`), never from here.
          this.unbuildable(row, 'terms notices are sent per manager by the terms-notice job');
          break;
        case 'MAINTENANCE': {
          // M27 (D-198, plan rulings 4 and 5): the window is the key; the times are the company's zone.
          const window = parseMaintenanceKey(row.key);
          if (!window) {
            this.unbuildable(row, 'malformed window key');
            break;
          }
          const facts = { startsAt: zonedStamp(window.startsAt, tz), endsAt: zonedStamp(window.endsAt, tz), zone: tz };
          notices.push({ id: row.id, kind: row.kind, content: (l) => maintenanceEmail(l, facts), recipients: await everyoneRecipients(db) });
          break;
        }
        case 'PAYMENT_FAILED': {
          // M27 (D-198, plan ruling 15): only while the invoice is still unpaid; the key is the attempt's id.
          const attempt = UUID.test(row.key)
            ? await db.paymentAttempt.findFirst({
                where: { id: row.key },
                select: { createdAt: true, invoice: { select: { number: true, amountKes: true, status: true } } },
              })
            : null;
          if (!attempt || attempt.invoice.status !== 'OPEN') {
            this.unbuildable(row, attempt ? 'invoice no longer open' : 'attempt missing');
            break;
          }
          const facts = { invoiceNumber: formatInvoiceNumber(attempt.invoice.number), amountKes: attempt.invoice.amountKes, attemptedOn: day(attempt.createdAt) };
          notices.push({ id: row.id, kind: row.kind, content: (l) => paymentFailedEmail(l, facts) });
          break;
        }
      }
    }
    return { notices, recipients };
  }

  /**
   * M18 (audit-21 item 21, ruling M18-g, D-168): the cancellation email, which has no `billing_notices` row (its kind
   * CHECK lists the kinds; a new one would need a migration). In the cancel's own tenant transaction this reads the
   * recipients (`managerRecipients`) and the company's zone, and answers the send, which the route runs once after the
   * commit (`AfterCommitEffect`). The send touches no database, so a transaction run again after a deadlock (T6) builds a
   * new one and only the committed attempt's is run. `endsAt` is the scheduled end (`cancelsAt`), or null for a cancel
   * that took effect at once.
   *
   * The send never throws. Each manager's email, in their own locale, goes through `sendWithRetry` (FR-M3, checklist 16:
   * a 429 or a 5xx is retried once after a short pause, with the same idempotency key), at most
   * CANCELLATION_SEND_CONCURRENCY at a time. A send that still fails is logged and reported by its error class only
   * (as `failed`): the in-app banner still shows the end. The provider's idempotency key is the cancel's own (subscription, `cancelledAt`,
   * manager), so the same cancel's email to one manager is one message. No provider configured: nothing is sent.
   */
  async prepareCancellation(db: TenantDb, cancel: { subscriptionId: string; cancelledAt: Date; endsAt: Date | null }): Promise<() => Promise<void>> {
    const { companyId, requestId } = currentTenant();
    const provider = this.email.provider();
    if (!provider) {
      this.logger.warn(`cancellation email company=${companyId}: EMAIL_PROVIDER is unset; no email sent`);
      return async () => undefined;
    }
    const company = await db.company.findFirst({ select: { timezone: true } });
    const recipients = await managerRecipients(db);
    const endsOn = cancel.endsAt ? dayInZone(cancel.endsAt, company?.timezone ?? DEFAULT_TIMEZONE) : null;
    return async () => {
      if (recipients.length === 0) this.logger.warn(`cancellation email company=${companyId}: no active manager with an email`);
      let reached = 0;
      let next = 0;
      // A small pool: at most CANCELLATION_SEND_CONCURRENCY sends in flight, each taking the next manager in id order.
      const worker = async (): Promise<void> => {
        while (next < recipients.length) {
          const r = recipients[next++]!;
          try {
            const content = cancellationEmail(r.locale, { endsOn });
            const idempotencyKey = `cancellation:${cancel.subscriptionId}:${cancel.cancelledAt.toISOString()}:${r.id}`;
            await this.sendWithRetry(provider, { to: r.email, ...content, idempotencyKey });
            reached += 1;
          } catch (err) {
            this.failed(companyId, 'CANCELLATION', `CANCELLATION user=${r.id}`, err, requestId, err instanceof Error ? err.name : 'error');
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(CANCELLATION_SEND_CONCURRENCY, recipients.length) }, worker));
      this.logger.log(`cancellation email company=${companyId} recipients=${reached} of=${recipients.length}`);
    };
  }

  /**
   * A price notice's facts at `sentAt`: every KES price of the plan before and after the row (fix round 1: the email lists
   * the ones that change, so a seat-only rise or a rise of the other interval never reads "X to X"), and the
   * first period start on or after the day the row reaches the company (`companyEffectiveFrom` with this `sentAt`).
   * "Before" is what the company would pay without the row (`resolvePriceDetailed` over the older rows), never the
   * plan's previous row.
   */
  private async priceChangeFacts(
    db: TenantDb,
    planPriceId: string,
    sub: { planId: string; interval: BillingIntervalValue; status: string; trialEndsAt: Date | null; periodEndsAt: Date | null },
    company: { createdAt: Date },
    sentAt: Date,
  ): Promise<(Omit<PriceChangeFacts, 'priceDate' | 'reachesYouOn'> & { from: Date; reaches: Date }) | null> {
    const target = await db.planPrice.findFirst({ where: { id: planPriceId } });
    if (!target) return null;
    const rows = sortPriceRows<PlanPrice>(await db.planPrice.findMany({ where: { planId: target.planId } }));
    const sent = await sentPriceNotices(db, rows.map((r) => r.id));
    sent.delete(target.id);
    const older = rows.filter((r) => r.effectiveFrom.getTime() < target.effectiveFrom.getTime());
    const at = new Date(Math.max(target.effectiveFrom.getTime(), sentAt.getTime()));
    const predecessor = resolvePriceDetailed(older, at, company, sent)?.row ?? null;
    const from = companyEffectiveFrom(target, predecessor, company, sentAt) ?? target.effectiveFrom;
    const before = predecessor ?? target;
    return {
      planId: target.planId,
      interval: sub.interval,
      monthly: { old: before.monthlyPriceKes, new: target.monthlyPriceKes },
      annual: { old: before.annualPriceKes, new: target.annualPriceKes },
      seat: { old: before.extraSeatPriceKes, new: target.extraSeatPriceKes },
      project: { old: before.extraProjectPriceKes, new: target.extraProjectPriceKes },
      from,
      reaches: nextPeriodStartFrom(sub, from),
    };
  }

  /**
   * A reserved notice whose email cannot be built (fix round 1): left unsent, with one warning. The sweep never selects
   * it for a retry again (billing-sweep.ts retries only price notices still needed on the current plan and receipts
   * whose payment exists), so this logs once per notice.
   */
  private unbuildable(row: { id: string; kind: string; companyId: string }, why: string): void {
    this.logger.warn(`billing notice left unsent company=${row.companyId} kind=${row.kind} notice=${row.id} reason=${why}`);
  }

  /**
   * Logs and reports a notice that was not sent. `kind` (M18, carry O3) is the notice kind being sent (a
   * `billing_notices.kind`, TERMS_CHANGE or CANCELLATION), or `delivery` when the failure came before the rows, and so
   * their kinds, were read; it becomes the report's `kind` tag, so Sentry groups the failures by kind.
   */
  private failed(companyId: string, kind: NoticeFailureKind, what: string, err: unknown, requestId?: string, trace: string = safeTrace(err)): void {
    this.logger.error(`billing notice not sent company=${companyId} ${what}`, trace);
    // M17 T7b: Sentry gets a fresh Error with the class name, not the provider's error: its message may quote the
    // recipient, and `beforeSend` scrubbing is the second line of defence, not the first (the log line's M16-i rule).
    const className = err instanceof Error ? err.name : 'error';
    getErrorReporter().report(new Error(`billing notice not sent: ${className}`), { companyId, ...(requestId ? { requestId } : {}), kind });
  }
}

/**
 * O5: the first period start on or after `from`, the day a new price first bills the company. A running period's
 * renewals start at `periodEndsAt` and every interval after it (an annual subscriber keeps its price to its period's
 * end); a trial's first period starts at the trial end at the earliest; with no running period (read-only) a period
 * starts when it is paid, so `from` itself.
 */
export function nextPeriodStartFrom(
  sub: { interval: BillingIntervalValue; status: string; trialEndsAt: Date | null; periodEndsAt: Date | null },
  from: Date,
): Date {
  if ((sub.status === 'ACTIVE' || sub.status === 'GRACE') && sub.periodEndsAt) {
    let start = sub.periodEndsAt;
    // Bounded: a period start is at most a few years ahead of a notice.
    for (let i = 0; i < 1200 && start.getTime() < from.getTime(); i++) start = addInterval(start, sub.interval);
    return start;
  }
  if (sub.status === 'TRIALING' && sub.trialEndsAt && sub.trialEndsAt.getTime() > from.getTime()) return sub.trialEndsAt;
  return from;
}
