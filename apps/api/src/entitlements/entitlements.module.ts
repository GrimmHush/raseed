import { Module } from '@nestjs/common';
import { EntitlementsService } from './entitlements.service';

/** PrismaModule is global, so it is not imported here. */
@Module({ providers: [EntitlementsService], exports: [EntitlementsService] })
export class EntitlementsModule {}
