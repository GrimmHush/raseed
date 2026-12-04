import { Module } from '@nestjs/common';
import { PlatformDirectoryService } from './platform-directory.service';

/**
 * The cross-tenant platform directory alone (D-055): PlatformDirectoryService, the sole reader of the
 * platform client. Its own module so BillingModule (webhooks) and PlatformModule (the console, which needs
 * BillingService) can both import it without importing each other.
 */
@Module({
  providers: [PlatformDirectoryService],
  exports: [PlatformDirectoryService],
})
export class PlatformDirectoryModule {}
