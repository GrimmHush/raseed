import { Module } from '@nestjs/common';
import { PlatformDirectoryService } from './platform-directory.service';

/**
 * Platform-level concerns that span tenants (D-055): the payment-webhook lookups now, the
 * platform-admin console in Task 6. PlatformDirectoryService is the sole reader of the
 * cross-tenant platform client.
 */
@Module({
  providers: [PlatformDirectoryService],
  exports: [PlatformDirectoryService],
})
export class PlatformModule {}
