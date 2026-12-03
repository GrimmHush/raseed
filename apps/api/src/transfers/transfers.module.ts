import { Module } from '@nestjs/common';
import { MovementsModule } from '../movements/movements.module';
import { ProjectsModule } from '../projects/projects.module';
import { SyncLedgerModule } from '../sync/sync-ledger.module';
import { ValuationModule } from '../valuation/valuation.module';
import { TransfersController } from './transfers.controller';
import { TransfersService } from './transfers.service';

/** AuditModule and PrismaModule are global. MovementsService and CorrectionsService come from MovementsModule. */
@Module({
  imports: [MovementsModule, ProjectsModule, ValuationModule, SyncLedgerModule],
  controllers: [TransfersController],
  providers: [TransfersService],
  exports: [TransfersService],
})
export class TransfersModule {}
