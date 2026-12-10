import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AuditModule } from './audit/audit.module';
import { BillingModule } from './billing/billing.module';
import { ClockModule } from './common/clock.module';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { RolesGuard } from './auth/guards/roles.guard';
import { buildPinoHttpOptions } from './common/logging/pino-options';
import { getEnv } from './config/env';
import { RequestIdMiddleware } from './common/logging/request-id.middleware';
import { EntitlementsModule } from './entitlements/entitlements.module';
import { CatalogModule } from './catalog/catalog.module';
import { HealthModule } from './health/health.module';
import { ItemSettingsModule } from './item-settings/item-settings.module';
import { PlansModule } from './plans/plans.module';
import { CustomFieldsModule } from './custom-fields/custom-fields.module';
import { AssetsModule } from './assets/assets.module';
import { AlertsModule } from './alerts/alerts.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { ReportsModule } from './reports/reports.module';
import { ImportsModule } from './imports/imports.module';
import { ProjectListsModule } from './project-lists/project-lists.module';
import { ProjectsModule } from './projects/projects.module';
import { UsersModule } from './users/users.module';
import { MeModule } from './me/me.module';
import { CompanyModule } from './company/company.module';
import { EditRequestsModule } from './edit-requests/edit-requests.module';
import { TransfersModule } from './transfers/transfers.module';
import { MovementsModule } from './movements/movements.module';
import { SyncModule } from './sync/sync.module';
import { PublicModule } from './public/public.module';
import { PlatformModule } from './platform/platform.module';
import { PrismaModule } from './prisma/prisma.module';
import { AfterCommitInterceptor } from './reports/pdf/after-commit';
import { TenantTransactionInterceptor } from './tenancy/tenant-transaction.interceptor';

@Module({
  imports: [LoggerModule.forRootAsync({ useFactory: () => buildPinoHttpOptions(getEnv()) }), PrismaModule, ClockModule, AuditModule, BillingModule, PlatformModule, AuthModule, MeModule, CompanyModule, EntitlementsModule, ProjectsModule, ProjectListsModule, PlansModule, AssetsModule, CustomFieldsModule, ItemSettingsModule, UsersModule, CatalogModule, MovementsModule, EditRequestsModule, TransfersModule, AlertsModule, ReportsModule, DashboardModule, ImportsModule, SyncModule, HealthModule, PublicModule],
  providers: [
    // Authenticated by default; a route opts out with @Public(). The opposite
    // default would make every new endpoint a potential leak.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    // Outermost interceptor: it produces a DeferredFile (a PDF render) only after the tenant
    // transaction below it has committed, so a render never holds a pooled connection (D-033).
    { provide: APP_INTERCEPTOR, useClass: AfterCommitInterceptor },
    { provide: APP_INTERCEPTOR, useClass: TenantTransactionInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
  }
}
