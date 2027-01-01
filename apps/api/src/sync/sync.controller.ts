import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ERROR_CODES, SYNC_BATCH_MAX, syncBatchSchema, type SyncReference, type SyncResponse } from '@raseed/shared';
import { AnyTenantRole } from '../auth/decorators/roles.decorator';
import { DomainException } from '../common/errors/domain.exception';
import { cleanText } from '../common/pipes/clean-text';
import { SYNC_THROTTLER, TenantRateLimit } from '../common/throttle/tenant-throttle';
import { ReadOnlyCheckedPerCommand } from '../billing/subscription-access.decorators';
import { ManualTenantTransaction } from '../tenancy/transaction-timeout.decorator';
import { SyncReferenceService } from './sync-reference.service';
import { SyncService } from './sync.service';

/**
 * Offline sync (D-044). `@AnyTenantRole()`: every tenant role is admitted, and each command is held to
 * its own online endpoint's roles, so a refusal is a per-command FORBIDDEN the client shows as a
 * sync issue, never a refused batch that would leave the whole queue stuck.
 *
 * M14-i (D-111): both routes are on the per-user `sync` bucket. A 429 refuses the batch whole, and the
 * client keeps it queued and tries again later (apps/web/src/offline/sync.ts), so nothing is lost.
 */
@Controller('sync')
@TenantRateLimit(SYNC_THROTTLER)
export class SyncController {
  constructor(
    private readonly sync: SyncService,
    private readonly reference: SyncReferenceService,
  ) {}

  /**
   * D-045: the read-only snapshot that fills the offline cache, for the caller's scope. Every role:
   * each part holds only what that role can already read online. One request transaction (the
   * interceptor's), so the parts agree with each other.
   */
  @Get('reference')
  @AnyTenantRole()
  snapshot(): Promise<SyncReference> {
    return this.reference.snapshot();
  }

  /**
   * @ManualTenantTransaction: the global interceptor holds no transaction across the handler (it runs one
   * short session pre-check, which refuses a user who must change a temporary password, M8 Task 9, before
   * any command is read); the service opens one per command. 200 with one result per command processed, in order.
   */
  @Post('commands')
  @AnyTenantRole()
  @HttpCode(HttpStatus.OK)
  @ManualTenantTransaction()
  // D-049: never refused as a whole; each command is REJECTED SUBSCRIPTION_READ_ONLY in READ_ONLY or
  // CANCELLED, and the client keeps it queued until the company pays.
  @ReadOnlyCheckedPerCommand()
  async commands(@Body() raw: unknown, @Req() req: Request): Promise<SyncResponse> {
    const auth = req.auth;
    if (!auth) throw DomainException.unauthenticated();
    // Counted before the parse, so an oversized batch has its own code rather than a field error.
    const commands = (raw as { commands?: unknown } | null)?.commands;
    if (Array.isArray(commands) && commands.length > SYNC_BATCH_MAX) {
      throw new DomainException(ERROR_CODES.SYNC_BATCH_TOO_LARGE, HttpStatus.UNPROCESSABLE_ENTITY, {
        count: commands.length,
        max: SYNC_BATCH_MAX,
      });
    }
    const body = syncBatchSchema.parse(cleanText(raw));
    return { results: await this.sync.run(body.commands, req, auth) };
  }
}
