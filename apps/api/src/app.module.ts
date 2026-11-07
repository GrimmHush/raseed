import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
// import { AuthModule } from './auth/auth.module'; // Task 7
import { RequestIdMiddleware } from './common/logging/request-id.middleware';
import { HealthModule } from './health/health.module';
// import { MeModule } from './me/me.module'; // Task 8
// import { PrismaModule } from './prisma/prisma.module'; // Task 6

@Module({
  imports: [
    // PrismaModule, // Task 6
    // AuthModule, // Task 7
    // MeModule, // Task 8
    HealthModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
  }
}
