import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ERROR_CODES, SYNC_BATCH_MAX, syncBatchSchema, type SyncResponse } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { ManualTenantTransaction } from '../tenancy/transaction-timeout.decorator';
import { SyncService } from './sync.service';

/**
 * Offline sync (D-044). No @Roles: every authenticated role is admitted, and each command is held to
 * its own online endpoint's roles, so a refusal is a per-command FORBIDDEN the client shows as a
 * sync issue, never a refused batch that would leave the whole queue stuck.
 */
@Controller('sync')
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  /**
   * @ManualTenantTransaction: the global interceptor opens no transaction; the service opens one per
   * command. 200 with one result per command processed, in order.
   */
  @Post('commands')
  @HttpCode(HttpStatus.OK)
  @ManualTenantTransaction()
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
    const body = syncBatchSchema.parse(raw);
    return { results: await this.sync.run(body.commands, req, auth) };
  }
}
