import { Module } from '@nestjs/common';
import { ItemSettingsController } from './item-settings.controller';
import { ItemSettingsService } from './item-settings.service';

/** AuditModule and PrismaModule are global. The alerts engine imports this for effectiveMinQty. */
@Module({
  controllers: [ItemSettingsController],
  providers: [ItemSettingsService],
  exports: [ItemSettingsService],
})
export class ItemSettingsModule {}
