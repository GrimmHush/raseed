import { Module } from '@nestjs/common';
import { ValuationService } from './valuation.service';

/**
 * PrismaModule is global, so it is not imported here. Exports ValuationService for the
 * movement module (the write path) and the item card (the read-only `project`).
 */
@Module({ providers: [ValuationService], exports: [ValuationService] })
export class ValuationModule {}
