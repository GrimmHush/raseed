import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { CustomFieldsModule } from '../custom-fields/custom-fields.module';
import { MovementsModule } from '../movements/movements.module';
import { ProjectListsModule } from '../project-lists/project-lists.module';
import { ProjectsModule } from '../projects/projects.module';
import { TransfersModule } from '../transfers/transfers.module';
import { ValuationModule } from '../valuation/valuation.module';
import { SyncController } from './sync.controller';
import { SyncLedgerModule } from './sync-ledger.module';
import { SyncReferenceService } from './sync-reference.service';
import { SyncService } from './sync.service';

/** D-044, D-045. PrismaModule and AuditModule are global. */
@Module({
  imports: [BillingModule, MovementsModule, TransfersModule, SyncLedgerModule, ProjectsModule, ProjectListsModule, CustomFieldsModule, ValuationModule],
  controllers: [SyncController],
  providers: [SyncService, SyncReferenceService],
})
export class SyncModule {}
