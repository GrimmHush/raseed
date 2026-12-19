import { Module } from '@nestjs/common';
import { getEnv } from '../config/env';
import { LEDGER_CHECKPOINT_EVERY, ValuationService } from './valuation.service';

/**
 * PrismaModule is global, so it is not imported here. Exports ValuationService for the
 * movement module (the write path) and the item card (the read-only `project`).
 *
 * `LEDGER_CHECKPOINT_EVERY` (M24, D-195) is read from the validated environment when the module is built, so a
 * test that sets it before `createTestApp()` gets its own value.
 */
@Module({
  providers: [ValuationService, { provide: LEDGER_CHECKPOINT_EVERY, useFactory: () => getEnv().LEDGER_CHECKPOINT_EVERY }],
  exports: [ValuationService],
})
export class ValuationModule {}
