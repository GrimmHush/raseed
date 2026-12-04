import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  billingQuoteQuerySchema,
  cancelSchema,
  checkoutSchema,
  extraSeatsPurchaseSchema,
  payInvoiceSchema,
  planChangeSchema,
  Role,
  upgradeSchema,
  type BillingQuoteQuery,
  type CheckoutInput,
  type ExtraSeatsPurchaseInput,
  type PayInvoiceInput,
  type PlanChangeInput,
  type UpgradeInput,
} from '@raseed/shared';
import { z } from 'zod';
import { Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { BillingService } from './billing.service';
import { PaymentsService } from './payments.service';
import { AllowWhenReadOnly } from './subscription-access.decorators';

const idParam = new ZodValidationPipe(z.string().uuid());
const emptyBody = new ZodValidationPipe(z.object({}).strict());

/**
 * D-050/D-051/D-052. MANAGEMENT only, except the price list. The GETs are `read` (never refused). Of
 * the POSTs, checkout, pay, cancel and export-request are `@AllowWhenReadOnly()`: a READ_ONLY or
 * CANCELLED company needs them to pay, cancel or ask for its export (D-049). Upgrade, extra seats and the plan
 * change are `write`: they mean something only while the company is writable.
 */
@Controller('billing')
@Roles(Role.MANAGEMENT)
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly payments: PaymentsService,
  ) {}

  /** Any authenticated role: the price list is not company data. */
  @Get('plans')
  @Roles()
  plans() {
    return this.billing.plans();
  }

  @Get('summary')
  summary() {
    return this.billing.summary();
  }

  @Get('quote')
  quote(@Query(new ZodValidationPipe(billingQuoteQuerySchema)) query: BillingQuoteQuery) {
    return this.billing.quote(query);
  }

  @Get('invoices')
  invoices() {
    return this.billing.listInvoices();
  }

  @Get('invoices/:id')
  invoice(@Param('id', idParam) id: string) {
    return this.billing.getInvoice(id);
  }

  @Post('checkout')
  @AllowWhenReadOnly()
  checkout(@Body(new ZodValidationPipe(checkoutSchema)) body: CheckoutInput) {
    return this.billing.checkout(body);
  }

  /** D-052: start paying an OPEN invoice through the configured provider. 200 with what the client does next. */
  @Post('invoices/:id/pay')
  @HttpCode(200)
  @AllowWhenReadOnly()
  pay(@Param('id', idParam) id: string, @Body(new ZodValidationPipe(payInvoiceSchema)) body: PayInvoiceInput) {
    return this.payments.pay(id, body);
  }

  @Post('upgrade')
  upgrade(@Body(new ZodValidationPipe(upgradeSchema)) body: UpgradeInput) {
    return this.billing.upgrade(body);
  }

  @Post('extra-seats')
  extraSeats(@Body(new ZodValidationPipe(extraSeatsPurchaseSchema)) body: ExtraSeatsPurchaseInput) {
    return this.billing.purchaseExtraSeats(body);
  }

  @Post('plan')
  @HttpCode(200)
  changePlan(@Body(new ZodValidationPipe(planChangeSchema)) body: PlanChangeInput) {
    return this.billing.changePlan(body);
  }

  @Post('cancel')
  @HttpCode(200)
  @AllowWhenReadOnly()
  cancel(@Body(new ZodValidationPipe(cancelSchema)) _body: unknown) {
    return this.billing.cancel();
  }

  @Post('export-request')
  @HttpCode(200)
  @AllowWhenReadOnly()
  exportRequest(@Body(emptyBody) _body: unknown) {
    return this.billing.requestExport();
  }
}
