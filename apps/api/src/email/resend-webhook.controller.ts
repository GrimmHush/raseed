import { CanActivate, Controller, HttpCode, HttpStatus, Injectable, Post, Req, UseGuards } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { ERROR_CODES } from '@raseed/shared';
import { Public } from '../auth/decorators/public.decorator';
import { DomainException } from '../common/errors/domain.exception';
import { SKIP_TENANT_THROTTLERS } from '../common/throttle/tenant-throttle';
import { getEnv } from '../config/env';
import { verifyResendSignature } from './resend-webhook-signature';
import { ResendWebhookService } from './resend-webhook.service';

/**
 * 404 while RESEND_WEBHOOK_SECRET is unset (C4: dormant until the owner sets it). A guard, so it answers before the
 * body is looked at: without the secret the route looks absent whatever is sent.
 */
@Injectable()
export class ResendWebhookEnabled implements CanActivate {
  canActivate(): boolean {
    if (!getEnv().RESEND_WEBHOOK_SECRET) throw DomainException.notFound('route');
    return true;
  }
}

/** Request headers as one string per name (lower-case, as Node gives them). */
function flatHeaders(req: Request): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(req.headers)) out[name] = Array.isArray(value) ? value[0] : value;
  return out;
}

/**
 * M17c (C4): Resend's delivery events for the terms-change emails. `@Public()`: Resend has no session, so no tenant
 * transaction opens (the interceptor skips unauthenticated requests). Never rate limited, as the payment webhooks
 * (M14-i): a refused event would be retried or lost.
 *
 * The body arrives as the exact bytes sent (`configureApp` mounts `express.raw` on this path before any JSON parser),
 * so the Svix signature is checked over what Resend signed. 200 for anything verified (an event about another email
 * included, so Resend stops retrying), 401 WEBHOOK_SIGNATURE_INVALID for a bad or stale signature, 404 while the secret
 * is unset.
 */
@SkipThrottle(SKIP_TENANT_THROTTLERS)
@Controller('webhooks')
export class ResendWebhookController {
  constructor(private readonly webhooks: ResendWebhookService) {}

  @Post('resend')
  @Public()
  @UseGuards(ResendWebhookEnabled)
  @HttpCode(200)
  async resend(@Req() req: Request): Promise<{ received: true }> {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const secret = getEnv().RESEND_WEBHOOK_SECRET as string;
    if (!verifyResendSignature(secret, flatHeaders(req), raw, Math.floor(Date.now() / 1000))) {
      throw new DomainException(ERROR_CODES.WEBHOOK_SIGNATURE_INVALID, HttpStatus.UNAUTHORIZED);
    }
    let body: unknown = null;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      // Verified but not JSON: nothing to apply; 200 so it is not retried.
    }
    await this.webhooks.apply(body, req.requestId);
    return { received: true };
  }
}
