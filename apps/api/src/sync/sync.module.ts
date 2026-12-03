import { Module } from '@nestjs/common';
import { MovementsModule } from '../movements/movements.module';
import { TransfersModule } from '../transfers/transfers.module';
import { SyncController } from './sync.controller';
import { SyncLedgerModule } from './sync-ledger.module';
import { SyncService } from './sync.service';

/** D-044. PrismaModule and AuditModule are global. */
@Module({
  imports: [MovementsModule, TransfersModule, SyncLedgerModule],
  controllers: [SyncController],
  providers: [SyncService],
})
export class SyncModule {}
