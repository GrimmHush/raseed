import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import {
  billingQuoteQuerySchema,
  cancelSchema,
  checkoutSchema,
  extraProjectsPurchaseSchema,
  extraProjectsSetSchema,
  extraSeatsPurchaseSchema,
  formatInvoiceNumber,
  pageQuerySchema,
  payInvoiceSchema,
  planChangeSchema,
  Role,
  upgradeSchema,
  type BillingQuoteQuery,
  type CancelInput,
  type CheckoutInput,
  type ExtraProjectsPurchaseInput,
  type ExtraProjectsSetInput,
  type ExtraSeatsPurchaseInput,
  type PageQuery,
  type PayInvoiceInput,
  type PlanChangeInput,
  type UpgradeInput,
} from '@raseed/shared';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import { PUBLIC_THROTTLER, skipAllBut } from '../auth/auth.throttle';
import { Public } from '../auth/decorators/public.decorator';
import { AnyTenantRole, Roles } from '../auth/decorators/roles.decorator';
import { DomainException } from '../common/errors/domain.exception';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { EXPORT_THROTTLER, TenantRateLimit } from '../common/throttle/tenant-throttle';
import { AfterCommitEffect, type DeferredFile } from '../reports/pdf/after-commit';
import { PdfRenderer, exportFileName } from '../reports/pdf.renderer';
import { TenantSessionCheck } from '../tenancy/tenant-session-check';
import { ManualTenantTransaction, RetryOnDeadlock } from '../tenancy/transaction-timeout.decorator';
import { BillingService } from './billing.service';
import { PaddleCheckoutService } from './paddle-checkout.service';
import { PaymentsService } from './payments.service';
import { AllowWhenReadOnly } from './subscription-access.decorators';
import { SubscriptionService } from './subscription.service';
import type { AuditActionCode } from '../reports/report-labels';

const idParam = new ZodValidationPipe(z.string().uuid());
const emptyBody = new ZodValidationPipe(z.object({}).strict());

/**
 * D-050/D-051/D-052. MANAGEMENT only, except the price list. The GETs are `read` (never refused). Of
 * the POSTs, checkout, pay, cancel and export-request are `@AllowWhenReadOnly()`: a READ_ONLY or
 * CANCELLED company needs them to pay, cancel or ask for its export (D-049). So is `PUT /billing/extra-projects`
 * (Ruling T4-a): a lapsed company may lower its extra projects to renew smaller, as it may archive (D-049 I2);
 * the service refuses a raise there with the same `SUBSCRIPTION_READ_ONLY`. Upgrade, extra seats, the
 * extra-project purchase and the plan change are `write`: they mean something only while the company is writable.
 * The invoice PDF (D-131, P-b) is a file route that is NOT `@SubscriptionExport()`: a lapsed company downloads its invoices.
 *
 * M18 (D-171): every route here that takes the company lock (`BillingService.locked()`) in the request's transaction is
 * `@RetryOnDeadlock()`. Each was read for effects outside the transaction: none has one (cancel's email is an
 * `AfterCommitEffect`, run once after the commit).
 */
@Controller('billing')
@Roles(Role.MANAGEMENT)
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly payments: PaymentsService,
    private readonly paddleCheckout: PaddleCheckoutService,
    private readonly subscriptions: SubscriptionService,
    private readonly pdf: PdfRenderer,
    private readonly audit: AuditService,
  ) {}

  /** Any authenticated role: the price list is not company data. */
  @Get('plans')
  @AnyTenantRole()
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

  /** M15 Task 13 (C12, D-129): `?limit=` or `?cursor=` asks for one keyset page and `nextCursor`; neither, every invoice. */
  @Get('invoices')
  invoices(@Query(new ZodValidationPipe(pageQuerySchema)) query: PageQuery) {
    return this.billing.listInvoices(query);
  }

  /**
   * C20 (D-131): the invoice as a PDF, in the reader's language, through the report template and the per-company PDF
   * slot (`PdfRenderer.prepare`; the render runs after the commit). Declared before `invoices/:id`, so `.pdf` is never
   * read as part of an id. P-b: open to a READ_ONLY or CANCELLED company, which needs its invoices to pay and to account
   * for what it paid; `@AllowWhenReadOnly()` records that, and without `@SubscriptionExport()` this GET is `read`.
   * O7: one INVOICE_DOWNLOADED row, written after the invoice is found (a 404 writes none) and before the render.
   * Filename `invoice-INV-000123_<company-day>.pdf`.
   */
  @Get('invoices/:id.pdf')
  @AllowWhenReadOnly()
  @TenantRateLimit(EXPORT_THROTTLER)
  async invoicePdf(@Param('id', idParam) id: string): Promise<DeferredFile> {
    const { report, number, day } = await this.billing.printableInvoice(id);
    await this.audit.record({ action: 'INVOICE_DOWNLOADED' satisfies AuditActionCode, entity: 'Invoice', entityId: id, after: { invoiceId: id, number } });
    return this.pdf.prepare(report, exportFileName(`invoice-${formatInvoiceNumber(number)}`, null, null, day, 'pdf'));
  }

  @Get('invoices/:id')
  invoice(@Param('id', idParam) id: string) {
    return this.billing.getInvoice(id);
  }

  @Post('checkout')
  @AllowWhenReadOnly()
  @RetryOnDeadlock()
  checkout(@Body(new ZodValidationPipe(checkoutSchema)) body: CheckoutInput) {
    return this.billing.checkout(body);
  }

  /**
   * M31 (D-201): what the checkout page needs to open Paddle. Public: Paddle's emails link there without a session, and
   * the client token is made to be seen by browsers. 503 unless Paddle is the provider.
   */
  @Public()
  @Get('paddle/config')
  @UseGuards(ThrottlerGuard)
  @SkipThrottle(skipAllBut(PUBLIC_THROTTLER))
  paddleConfig() {
    return this.paddleCheckout.publicConfig();
  }

  /**
   * M31 (D-201): start a Paddle subscription; 200 with the checkout page's address. 503 unless Paddle is the provider.
   * `@ManualTenantTransaction` like pay: Paddle is called after the service's own transaction commits.
   */
  @Post('paddle/checkout')
  @HttpCode(200)
  @AllowWhenReadOnly()
  @ManualTenantTransaction()
  startPaddle(@Body(new ZodValidationPipe(checkoutSchema)) body: CheckoutInput, @Req() req: Request) {
    const auth = req.auth;
    if (!auth) throw DomainException.unauthenticated();
    return this.paddleCheckout.start(body, {
      partial: TenantSessionCheck.contextFor(req, auth),
      auth,
      gate: { access: 'exempt', subscriptions: this.subscriptions },
    });
  }

  /**
   * D-052: start paying an OPEN invoice through the configured provider. 200 with what the client does
   * next. `@ManualTenantTransaction` (Task 5c): the interceptor holds no transaction across the handler. It
   * runs one short session pre-check (M8 Task 9: a user who must change a temporary password is refused
   * there; the route is exempt, so no subscription lookup); the service checks the session again in its own
   * short transaction, commits, and then calls the provider.
   */
  @Post('invoices/:id/pay')
  @HttpCode(200)
  @AllowWhenReadOnly()
  @ManualTenantTransaction()
  pay(@Param('id', idParam) id: string, @Body(new ZodValidationPipe(payInvoiceSchema)) body: PayInvoiceInput, @Req() req: Request) {
    const auth = req.auth;
    if (!auth) throw DomainException.unauthenticated();
    return this.payments.pay(id, body, {
      partial: TenantSessionCheck.contextFor(req, auth),
      auth,
      gate: { access: 'exempt', subscriptions: this.subscriptions },
    });
  }

  /**
   * M15 (C21, P-d, D-123): how the invoice's latest payment attempt stands (NONE | PENDING | FAILED | PAID), for the
   * pay panel's poll. `@ManualTenantTransaction` like pay: the service reads in one short transaction and asks the
   * provider (an MPESA attempt at least 15 s old, at most once per 10 s per attempt) with no transaction open.
   */
  @Get('invoices/:id/attempt')
  @ManualTenantTransaction()
  attempt(@Param('id', idParam) id: string, @Req() req: Request) {
    const auth = req.auth;
    if (!auth) throw DomainException.unauthenticated();
    return this.payments.attemptStatus(id, {
      partial: TenantSessionCheck.contextFor(req, auth),
      auth,
      gate: { access: 'exempt', subscriptions: this.subscriptions },
    });
  }

  @Post('upgrade')
  @RetryOnDeadlock()
  upgrade(@Body(new ZodValidationPipe(upgradeSchema)) body: UpgradeInput) {
    return this.billing.upgrade(body);
  }

  @Post('extra-seats')
  @RetryOnDeadlock()
  extraSeats(@Body(new ZodValidationPipe(extraSeatsPurchaseSchema)) body: ExtraSeatsPurchaseInput) {
    return this.billing.purchaseExtraSeats(body);
  }

  /** M8 R4: an EXTRA_PROJECT invoice (ACTIVE only). */
  @Post('extra-projects')
  @RetryOnDeadlock()
  extraProjects(@Body(new ZodValidationPipe(extraProjectsPurchaseSchema)) body: ExtraProjectsPurchaseInput) {
    return this.billing.purchaseExtraProjects(body);
  }

  /**
   * M8 R4: set the count; a raise is free only in the trial, a lower must fit the ACTIVE projects. T4-a: a
   * lower is allowed in READ_ONLY and CANCELLED too; the service refuses a raise there.
   */
  @Put('extra-projects')
  @AllowWhenReadOnly()
  @RetryOnDeadlock()
  setExtraProjects(@Body(new ZodValidationPipe(extraProjectsSetSchema)) body: ExtraProjectsSetInput) {
    return this.billing.setExtraProjects(body);
  }

  @Post('plan')
  @HttpCode(200)
  @RetryOnDeadlock()
  changePlan(@Body(new ZodValidationPipe(planChangeSchema)) body: PlanChangeInput) {
    return this.billing.changePlan(body);
  }

  /**
   * M18 (O7, M18-a, M18-g, D-168): the body may carry a reason code and a short note. The answer is the summary; the
   * cancellation email goes to each manager once the transaction has committed (`AfterCommitEffect`), so a refused or
   * rolled-back cancel sends nothing, and the response waits for the send.
   */
  @Post('cancel')
  @HttpCode(200)
  @AllowWhenReadOnly()
  @RetryOnDeadlock()
  async cancel(@Body(new ZodValidationPipe(cancelSchema)) body: CancelInput) {
    const { summary, notify } = await this.billing.cancel({ reason: body.reason, note: body.note });
    return new AfterCommitEffect(summary, notify);
  }

  /**
   * M17-e: undo a scheduled cancel while it has not taken effect. `write` (no `@AllowWhenReadOnly()`): once the cancel
   * has taken effect the company is CANCELLED and the read-only gate refuses first; the service answers
   * `CANCEL_NOT_SCHEDULED` for every other state, and `REFUND_ENDED_ACCESS` when a refund ended access (M18, O4).
   */
  @Post('cancel/undo')
  @HttpCode(200)
  @RetryOnDeadlock()
  undoCancel(@Body(emptyBody) _body: unknown) {
    return this.billing.undoCancel();
  }

  @Post('export-request')
  @HttpCode(200)
  @AllowWhenReadOnly()
  @RetryOnDeadlock()
  exportRequest(@Body(emptyBody) _body: unknown) {
    return this.billing.requestExport();
  }
}
