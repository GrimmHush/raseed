import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { getStorageToken, ThrottlerModule } from '@nestjs/throttler';
import { EmailModule } from '../email/email.module';
import { PrismaService } from '../prisma/prisma.service';
import { AccountLockService } from './account-lock.service';
import { AuthController } from './auth.controller';
import { BreachedPasswordRegistry } from './breached-password/breached-password.registry';
import { AuthService } from './auth.service';
import { LegalModule } from '../legal/legal.module';
import { MfaService } from './mfa.service';
import { authThrottlerOptions } from './auth.throttle';
import { PasswordService } from './password.service';
import { PgThrottlerStorage } from './pg-throttler.storage';
import { TokenService } from './token.service';

@Module({
  imports: [
    JwtModule.register({}),
    EmailModule,
    // M16-g/M17: the Terms and Privacy versions signup holds a new owner to (LegalVersionsProvider, one instance, owned
    // by LegalModule; a test stubs it).
    LegalModule,
    // forRootAsync, not forRoot: the factory runs at module init, so importing
    // this module in a unit test does not demand a full environment at import
    // time. ThrottlerModule is @Global(), so its providers reach the
    // route-level ThrottlerGuard in AuthController. The store is built here, once, on the global
    // PrismaService (D-085).
    ThrottlerModule.forRootAsync({
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) => authThrottlerOptions(new PgThrottlerStorage(prisma)),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    PasswordService,
    TokenService,
    // The throttler's own store instance, under its class as a token, so the per-account limit
    // counts in the same table through the same object.
    { provide: PgThrottlerStorage, useExisting: getStorageToken() },
    // The per-account failed-login limit (M10-d); exported for the platform sign-in and its MFA step.
    AccountLockService,
    // M10 gap 10: the breached-password checker, chosen by BREACHED_PASSWORD_CHECK.
    BreachedPasswordRegistry,
    // M14 (D-110): the signed-in user's own two-step sign-in, behind /me/mfa (MeModule).
    MfaService,
  ],
  exports: [TokenService, PasswordService, PgThrottlerStorage, AccountLockService, AuthService, MfaService],
})
export class AuthModule {}
