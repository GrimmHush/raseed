import { Body, CanActivate, Controller, Get, HttpCode, Injectable, Param, Post, Req, UseGuards } from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';
import { fakeCompleteSchema, type FakeCompleteInput } from '@raseed/shared';
import { z } from 'zod';
import { PUBLIC_THROTTLER, skipAllBut } from '../auth/auth.throttle';
import { Public } from '../auth/decorators/public.decorator';
import { DomainException } from '../common/errors/domain.exception';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { SKIP_TENANT_THROTTLERS } from '../common/throttle/tenant-throttle';
import { PaddleCheckoutService } from './paddle-checkout.service';
import { PaddleWebhookService } from './paddle-webhook.service';
import { PaymentWebhookService } from './payment-webhook.service';
import { PADDLE } from './providers/paddle-events';
import { PaymentProviderRegistry } from './providers/provider.registry';

const providerParam = new ZodValidationPipe(z.string().regex(/^[a-z]{1,20}$/));

/** Request headers as one string per name (lower-case, as Node gives them). */
function flatHeaders(req: Request): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(req.headers)) out[name] = Array.isArray(value) ? value[0] : value;
  return out;
}

/**
 * 404 unless the configured provider is the fake one. A guard, so it answers before the body pipe:
 * without the fake, the route looks absent whatever is sent.
 */
@Injectable()
export class FakeProviderOnly implements CanActivate {
  constructor(private readonly providers: PaymentProviderRegistry) {}

  canActivate(): boolean {
    if (!this.providers.fake()) throw DomainException.notFound('route');
    return true;
  }
}

/**
 * D-052: the provider-facing routes. `@Public()`: a provider has no company session, so no tenant
 * transaction opens for these (the interceptor skips unauthenticated requests) and the read-only
 * gate never applies. Not under `BillingController`, whose class-level MANAGEMENT role would apply.
 */
// M14-i (D-111): never rate limited; a refused provider webhook would be retried or lost.
@SkipThrottle(SKIP_TENANT_THROTTLERS)
@Controller('billing')
export class PaymentWebhookController {
  constructor(
    private readonly webhooks: PaymentWebhookService,
    private readonly paddle: PaddleWebhookService,
    private readonly paddleCheckout: PaddleCheckoutService,
  ) {}

  /**
   * The body arrives as the exact bytes sent: `configureApp` mounts `express.raw` on this path
   * before any JSON parser (A9), so the signature is checked over what the provider signed. 200 for
   * anything verified (including UNMATCHED and IGNORED, so the provider stops retrying), 401 for a
   * bad signature, 404 for a provider that is not the configured one.
   */
  @Post('webhooks/:provider')
  @Public()
  @HttpCode(200)
  async webhook(@Param('provider', providerParam) provider: string, @Req() req: Request) {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    // Paddle sells to the customer itself, so its events are more than payments of our invoices (M31, D-201).
    if (provider === PADDLE) await this.paddle.handle(raw, flatHeaders(req), req.requestId);
    else await this.webhooks.handle(provider, raw, flatHeaders(req), req.requestId);
    return { received: true };
  }

  /**
   * M31 (D-201): what the checkout page needs to open Paddle. Public: Paddle's emails link there without a session, and
   * the client token is made to be seen by browsers. 503 unless Paddle is the provider. Here and not in
   * BillingController, whose class-level role would win over `@Public()`.
   */
  @Public()
  @Get('paddle/config')
  @UseGuards(ThrottlerGuard)
  @SkipThrottle(skipAllBut(PUBLIC_THROTTLER))
  paddleConfig() {
    return this.paddleCheckout.publicConfig();
  }

  /** The fake checkout's "Pay" button (D-052). 404 unless PAYMENT_PROVIDER=fake. */
  @Post('fake/complete')
  @Public()
  @UseGuards(FakeProviderOnly)
  @HttpCode(200)
  complete(@Body(new ZodValidationPipe(fakeCompleteSchema)) body: FakeCompleteInput, @Req() req: Request) {
    return this.webhooks.completeFake(body.ref, req.requestId);
  }
}
