import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { FullExportService } from './full-export.service';
import { PlatformAuthController } from './platform-auth.controller';
import { PlatformAuthGuard } from './platform-auth.guard';
import { PlatformDirectoryModule } from './platform-directory.module';
import { PlatformTokenService } from './platform-token.service';
import { PlatformController } from './platform.controller';
import { PlatformService } from './platform.service';

/**
 * D-053: the platform-admin console -- its own sign-in, token and guard, the company list and detail, manual
 * payments, setup fees, and the cancelled company's full export. The cross-tenant reads stay in
 * PlatformDirectoryService (D-055, its own module so BillingModule's webhooks can use it without this module).
 */
@Module({
  imports: [JwtModule.register({}), AuthModule, BillingModule, PlatformDirectoryModule],
  controllers: [PlatformAuthController, PlatformController],
  providers: [PlatformService, PlatformTokenService, PlatformAuthGuard, FullExportService],
})
export class PlatformModule {}
