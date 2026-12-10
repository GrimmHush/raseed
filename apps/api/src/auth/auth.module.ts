import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { EmailModule } from '../email/email.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { authThrottlerOptions } from './auth.throttle';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';

@Module({
  imports: [
    JwtModule.register({}),
    EmailModule,
    // forRootAsync, not forRoot: the factory runs at module init, so importing
    // this module in a unit test does not demand a full environment at import
    // time. ThrottlerModule is @Global(), so its providers reach the
    // route-level ThrottlerGuard in AuthController.
    ThrottlerModule.forRootAsync({ useFactory: authThrottlerOptions }),
  ],
  controllers: [AuthController],
  providers: [AuthService, PasswordService, TokenService],
  exports: [TokenService, PasswordService],
})
export class AuthModule {}
