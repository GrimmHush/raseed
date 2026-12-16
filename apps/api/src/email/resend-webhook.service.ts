import { Injectable, Logger } from '@nestjs/common';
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
      const row = await db.termsEmailSend.findFirst({ where: { providerMessageId: emailId }, select: { id: true, deliveryStatus: true, deliveryAt: true } });
      if (!row) return 'unknown';
      const current = row.deliveryStatus === null ? 0 : (RANK[row.deliveryStatus] ?? 0);
      const newer = row.deliveryAt === null || at.getTime() >= row.deliveryAt.getTime();
      if (rank < current || (rank === current && !newer)) return 'stale';
      await db.termsEmailSend.updateMany({ where: { id: row.id }, data: { deliveryStatus: status, deliveryAt: at } });
      return 'updated';
    });
    if (outcome === 'updated') this.logger.log(`terms email delivery company=${companyId} status=${status}`);
    return outcome;
  }
}
