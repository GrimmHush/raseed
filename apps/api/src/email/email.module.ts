import { Module } from '@nestjs/common';
import { EmailRegistry } from './email.registry';

/** M8 Task 11: the email provider seam. Imported by AuthModule (forgot-password and reset emails). */
@Module({
  providers: [EmailRegistry],
  exports: [EmailRegistry],
})
export class EmailModule {}
