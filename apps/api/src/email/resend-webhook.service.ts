import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { Clock } from '../common/clock';
import { PlatformDirectoryService } from '../platform/platform-directory.service';
import { PrismaService } from '../prisma/prisma.service';
import { systemTenantContext } from '../tenancy/tenant-context';

/**
 * The delivery events kept on a terms email, by rank: a later event replaces an earlier one only if it ranks at least
 * as high (events can arrive out of order: a late `sent` never overwrites `delivered`). Equal ranks keep the newest.
 * Any other event (opened, clicked, scheduled, received) is ignored.
 */
const RANK: Record<string, number> = {
  sent: 1,
  delivery_delayed: 2,
  delivered: 3,
  failed: 3,
  suppressed: 3,
  bounced: 4,
  complained: 5,
};

/** The stored status's rank, in SQL (the same table as RANK; an unknown or NULL status ranks 0). */
const STORED_RANK = Prisma.sql`(CASE "deliveryStatus" ${Prisma.join(
  Object.entries(RANK).map(([k, v]) => Prisma.sql`WHEN ${k} THEN ${v}`),
  ' ',
)} ELSE 0 END)`;

const eventSchema = z.object({
  type: z.string().max(60),
  created_at: z.string().max(60).optional(),
  data: z.object({ email_id: z.string().min(1).max(100) }).passthrough(),
});

/** What one webhook did: `updated` (a terms email's status moved), or why not. */
export type ResendWebhookOutcome = 'updated' | 'stale' | 'ignored' | 'unknown';

/**
 * M17c (C4): `POST /webhooks/resend`. A verified event about a terms-change email (`terms_email_sends`, found by its
 * `providerMessageId`) sets that row's `deliveryStatus` (the event type without `email.`) and `deliveryAt` (the event's
 * `created_at`, else the app clock).
 *
 * The webhook has no tenant: the company is found through the platform role (`PlatformDirectoryService`, a SELECT the
 * `platform_directory` policy allows), then the row is updated as the app role in a system tenant context, as the
 * Paystack webhook applies a payment. Every other email Raseed sends shares the Resend account, so most events match
 * no row: those are answered 200 and dropped (`unknown`), so Resend does not retry them.
 */
@Injectable()
export class ResendWebhookService {
  private readonly logger = new Logger('ResendWebhook');

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly directory: PlatformDirectoryService,
  ) {}

  async apply(body: unknown, requestId?: string): Promise<ResendWebhookOutcome> {
    const parsed = eventSchema.safeParse(body);
    if (!parsed.success || !parsed.data.type.startsWith('email.')) return 'ignored';
    const status = parsed.data.type.slice('email.'.length);
    const rank = RANK[status];
    if (rank === undefined) return 'ignored';
    const emailId = parsed.data.data.email_id;
    const stamped = parsed.data.created_at ? new Date(parsed.data.created_at) : null;
    const at = stamped && Number.isFinite(stamped.getTime()) ? stamped : this.clock.now();

    const companyId = await this.directory.findTermsEmailSendCompany(emailId);
    if (companyId === null) return 'unknown';
    const outcome = await this.prisma.runInTenant(systemTenantContext(companyId, requestId), async (db): Promise<ResendWebhookOutcome> => {
      // Review I1: the rank rule is in the UPDATE's WHERE, so it is checked against the row as it stands when the update
      // takes the row lock. Two events for one email at once serialise on that lock and the second re-checks the rule
      // against the first's write (READ COMMITTED re-evaluates WHERE on the updated row): a late `sent` committed
      // after `complained` cannot overwrite it.
      const updated = await db.$executeRaw`
        UPDATE "terms_email_sends" SET "deliveryStatus" = ${status}, "deliveryAt" = ${at}::timestamptz
        WHERE "providerMessageId" = ${emailId}
          AND (${STORED_RANK} < ${rank}
            OR (${STORED_RANK} = ${rank} AND ("deliveryAt" IS NULL OR "deliveryAt" <= ${at}::timestamptz)))`;
      if (updated > 0) return 'updated';
      const row = await db.termsEmailSend.findFirst({ where: { providerMessageId: emailId }, select: { id: true } });
      return row ? 'stale' : 'unknown';
    });
    if (outcome === 'updated') this.logger.log(`terms email delivery company=${companyId} status=${status}`);
    return outcome;
  }
}
