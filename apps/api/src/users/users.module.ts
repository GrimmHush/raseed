import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { EntitlementsModule } from '../entitlements/entitlements.module';
import { ProjectsModule } from '../projects/projects.module';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [AuthModule, BillingModule, EntitlementsModule, ProjectsModule],
  controllers: [UsersController],
  providers: [UsersService],
})
export class UsersModule {}
