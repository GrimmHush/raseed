import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req, Res, StreamableFile } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  pageQuerySchema,
  platformAuditQuerySchema,
  platformCompanyCountrySchema,
  platformManualPaymentSchema,
  platformMetricsQuerySchema,
  platformResolvePaymentSchema,
  platformSetupFeeSchema,
  type PageQuery,
  type PlatformAdmin,
  type PlatformAuditQuery,
  type PlatformCompanyCountryInput,
  type PlatformManualPaymentInput,
  type PlatformMetricsQuery,
  type PlatformResolvePaymentInput,
  type PlatformSetupFeeInput,
} from '@raseed/shared';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { CurrentPlatformAdmin, PlatformAuth } from './platform-auth.decorator';
import { PlatformService, type PlatformActor } from './platform.service';

const companyIdParam = new ZodValidationPipe(z.string().uuid());
const paymentIdParam = new ZodValidationPipe(z.string().uuid());
/** The reset and export take no input; anything sent must at least be an empty object. */
const emptyBody = new ZodValidationPipe(z.object({}).strict().optional());

const actor = (admin: PlatformAdmin, req: Request): PlatformActor => ({ admin, requestId: req.requestId, ip: req.ip });

/**
 * D-053: the platform-admin console. `@PlatformAuth()` on the CLASS: every route here is `@Public()` to the
 * tenant guard and guarded by PlatformAuthGuard, so a tenant token is 401 and a route added later cannot be
 * left unguarded. Each tenant write the service makes runs in a system tenant context and audits the admin.
 */
@Controller('platform')
@PlatformAuth()
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  /** M15 Task 13 (C12, D-129): `?limit=` or `?cursor=` asks for one keyset page and `nextCursor`; neither, the whole list. */
  @Get('companies')
  companies(@Query(new ZodValidationPipe(pageQuerySchema)) query: PageQuery) {
    return this.platform.listCompanies(query);
  }

  @Get('companies/:id')
  company(@Param('id', companyIdParam) id: string, @CurrentPlatformAdmin() admin: PlatformAdmin, @Req() req: Request) {
    return this.platform.getCompany(id, actor(admin, req));
  }

  @Get('payment-events/unmatched')
  unmatchedEvents() {
    return this.platform.unmatchedEvents();
  }

  /** M10 Task 5 (gap 12): the platform realm's sign-ins and actions, newest first, `(at, id)`-cursor paged. */
  @Get('audit')
  audit(@Query(new ZodValidationPipe(platformAuditQuerySchema)) query: PlatformAuditQuery) {
    return this.platform.listAudit(query);
  }

  /**
   * M18 Task 8 (D-172): the platform metrics, `?weeks=` 1 to 26 (default 12), the last being the week in progress.
   * Counts and codes only; no platform audit row (aggregate, no company's detail).
   */
  @Get('metrics')
  metrics(@Query(new ZodValidationPipe(platformMetricsQuerySchema)) query: PlatformMetricsQuery) {
    return this.platform.metrics(query);
  }

  /** A bank transfer (or other) against one invoice, through applyPayment. 200 with APPLIED or UNAPPLIED. */
  @Post('companies/:id/payments')
  @HttpCode(200)
  payment(
    @Param('id', companyIdParam) id: string,
    @Body(new ZodValidationPipe(platformManualPaymentSchema)) body: PlatformManualPaymentInput,
    @CurrentPlatformAdmin() admin: PlatformAdmin,
    @Req() req: Request,
  ) {
    return this.platform.recordPayment(id, body, actor(admin, req));
  }

  /**
   * M16 (M15 ruling 36): mark an unapplied payment resolved, with a note. 200 with `{ paymentId, companyId, resolvedAt }`;
   * 409 PAYMENT_ALREADY_RESOLVED the second time; 404 for an unknown or an applied payment.
   */
  @Post('payments/:id/resolve')
  @HttpCode(200)
  resolvePayment(
    @Param('id', paymentIdParam) id: string,
    @Body(new ZodValidationPipe(platformResolvePaymentSchema)) body: PlatformResolvePaymentInput,
    @CurrentPlatformAdmin() admin: PlatformAdmin,
    @Req() req: Request,
  ) {
    return this.platform.resolvePayment(id, body, actor(admin, req));
  }

  /** M15 (C18, D-123): set or clear the company's country (M-Pesa is offered unless it is set and not KE). 200 with the row. */
  @Put('companies/:id/country')
  setCountry(
    @Param('id', companyIdParam) id: string,
    @Body(new ZodValidationPipe(platformCompanyCountrySchema)) body: PlatformCompanyCountryInput,
    @CurrentPlatformAdmin() admin: PlatformAdmin,
    @Req() req: Request,
  ) {
    return this.platform.setCompanyCountry(id, body, actor(admin, req));
  }

  /** 201 with the PAID SETUP_FEE invoice. */
  @Post('companies/:id/setup-fee')
  setupFee(
    @Param('id', companyIdParam) id: string,
    @Body(new ZodValidationPipe(platformSetupFeeSchema)) body: PlatformSetupFeeInput,
    @CurrentPlatformAdmin() admin: PlatformAdmin,
    @Req() req: Request,
  ) {
    return this.platform.recordSetupFee(id, body, actor(admin, req));
  }

  /**
   * The cancelled company's one full export, as an .xlsx download (D-053). The path has no `.xlsx` suffix: it is
   * a POST that spends the export, not a file route of the tenant app (D-049's file-route rule is for those).
   */
  @Post('companies/:id/export')
  @HttpCode(200)
  async exportCompany(
    @Param('id', companyIdParam) id: string,
    @Body(emptyBody) _body: unknown,
    @CurrentPlatformAdmin() admin: PlatformAdmin,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { file, fileName } = await this.platform.exportCompany(id, actor(admin, req));
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(file);
  }

  /** M6-l, Ruling P-5: give a cancelled company its used export back. 200 with the company row. */
  @Post('companies/:id/export/reset')
  @HttpCode(200)
  resetExport(
    @Param('id', companyIdParam) id: string,
    @Body(emptyBody) _body: unknown,
    @CurrentPlatformAdmin() admin: PlatformAdmin,
    @Req() req: Request,
  ) {
    return this.platform.resetExport(id, actor(admin, req));
  }
}
