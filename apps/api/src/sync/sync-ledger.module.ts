import { Module } from '@nestjs/common';
import { SyncCommandLedger } from './sync-command-ledger.service';

/**
 * The idempotency ledger alone (D-044, B1), with no dependency on the movement or transfer modules,
 * so those modules' online endpoints (Task 1b) can import it while SyncModule imports them.
 * PrismaModule is global.
 */
@Module({
  providers: [SyncCommandLedger],
  exports: [SyncCommandLedger],
})
export class SyncLedgerModule {}
