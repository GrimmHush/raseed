import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { MeController } from './me.controller';
import { MeMfaController } from './me-mfa.controller';
import { MeService } from './me.service';

@Module({ imports: [BillingModule, AuthModule], controllers: [MeController, MeMfaController], providers: [MeService] })
export class MeModule {}
