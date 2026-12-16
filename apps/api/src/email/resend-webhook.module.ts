import { Module } from '@nestjs/common';
import { PlatformDirectoryModule } from '../platform/platform-directory.module';
import { ResendWebhookController, ResendWebhookEnabled } from './resend-webhook.controller';
import { ResendWebhookService } from './resend-webhook.service';

/** M17c (C4): `POST /webhooks/resend`, the terms emails' delivery status. */
@Module({
  imports: [PlatformDirectoryModule],
  controllers: [ResendWebhookController],
  providers: [ResendWebhookService, ResendWebhookEnabled],
})
export class ResendWebhookModule {}
