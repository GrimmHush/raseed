import { Body, Controller, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { checkoutSchema, paddleChangeSchema, Role, type CheckoutInput, type PaddleChangeInput } from '@raseed/shared';
import { z } from 'zod';
import { Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { ManualTenantTransaction } from '../tenancy/transaction-timeout.decorator';
import { PaddleCheckoutService } from './paddle-checkout.service';
import { PaddleSubscriptionService } from './paddle-subscription.service';
import { paySession } from './pay-session';
import { AllowWhenReadOnly } from './subscription-access.decorators';
import { SubscriptionService } from './subscription.service';

const idParam = new ZodValidationPipe(z.string().uuid());

/**
 * M31 (D-201, D-203): what a manager does with a card subscription. Every route is `@ManualTenantTransaction`: Paddle is
 * called with no transaction open. 503 unless Paddle is the provider. Starting to pay, changing the card and reading an
 * invoice stay open to a read-only company; buying more needs an active one.
 */
@Controller('billing/paddle')
@Roles(Role.MANAGEMENT)
export class PaddleBillingController {
  constructor(
    private readonly checkouts: PaddleCheckoutService,
    private readonly card: PaddleSubscriptionService,
    private readonly subscriptions: SubscriptionService,
  ) {}

  /** The checkout page's address for a new subscription. */
  @Post('checkout')
  @HttpCode(200)
  @AllowWhenReadOnly()
  @ManualTenantTransaction()
  checkout(@Body(new ZodValidationPipe(checkoutSchema)) body: CheckoutInput, @Req() req: Request) {
    return this.checkouts.start(body, paySession(req, 'exempt', this.subscriptions));
  }

  @Post('change/preview')
  @HttpCode(200)
  @ManualTenantTransaction()
  preview(@Body(new ZodValidationPipe(paddleChangeSchema)) body: PaddleChangeInput, @Req() req: Request) {
    return this.card.preview(body, paySession(req, 'write', this.subscriptions));
  }

  /** Charges the card now. The client reads the summary again for the result. */
  @Post('change')
  @HttpCode(200)
  @ManualTenantTransaction()
  async change(@Body(new ZodValidationPipe(paddleChangeSchema)) body: PaddleChangeInput, @Req() req: Request) {
    await this.card.change(body, paySession(req, 'write', this.subscriptions));
    return { changed: true };
  }

  @Post('card')
  @HttpCode(200)
  @AllowWhenReadOnly()
  @ManualTenantTransaction()
  cardPage(@Req() req: Request) {
    return this.card.cardUrl(paySession(req, 'exempt', this.subscriptions));
  }

  /** A short-lived link, so it is asked for when it is wanted and never stored. */
  @Post('payments/:id/invoice')
  @HttpCode(200)
  @AllowWhenReadOnly()
  @ManualTenantTransaction()
  invoice(@Param('id', idParam) id: string, @Req() req: Request) {
    return this.card.invoiceUrl(id, paySession(req, 'exempt', this.subscriptions));
  }
}
