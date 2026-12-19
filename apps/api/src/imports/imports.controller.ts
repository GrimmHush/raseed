import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Request, Response } from 'express';
import {
  IMPORT_MAX_FILE_BYTES,
  importCommitBodySchema,
  ImportKind,
  importUndoSchema,
  importUploadBodySchema,
  pageQuerySchema,
  Role,
  type ImportCommitBody,
  type ImportUndoBody,
  type ImportJobDto,
  type ImportJobListItem,
  type ImportJobPage,
  type ImportKindValue,
  type PageQuery,
} from '@raseed/shared';
import { z } from 'zod';
import { Roles } from '../auth/decorators/roles.decorator';
import { SubscriptionExport } from '../billing/subscription-access.decorators';
import { SubscriptionService } from '../billing/subscription.service';
import { DomainException } from '../common/errors/domain.exception';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { EXPORT_THROTTLER, IMPORT_THROTTLER, TenantRateLimit } from '../common/throttle/tenant-throttle';
import { TenantSessionCheck } from '../tenancy/tenant-session-check';
import { ManualTenantTransaction, TenantTransactionTimeout } from '../tenancy/transaction-timeout.decorator';
import { COMMIT_TX_TIMEOUT_MS, ImportsService, type UploadedImportFile } from './imports.service';

const idParam = new ZodValidationPipe(z.string().uuid());
const kindParam = new ZodValidationPipe(z.nativeEnum(ImportKind));
const uploadBody = new ZodValidationPipe(importUploadBodySchema);

/**
 * The import centre (D-039). Every route is STORES_MANAGER's: import is never a way round D-029's
 * catalog rule, so every other role gets 403 here.
 */
@Controller('imports')
@Roles(Role.STORES_MANAGER)
export class ImportsController {
  constructor(
    private readonly imports: ImportsService,
    private readonly subscriptions: SubscriptionService,
  ) {}

  /** The template for a kind, in the caller's language, with the company's custom field columns. */
  @Get('templates/:kind.xlsx')
  @SubscriptionExport()
  @TenantRateLimit(EXPORT_THROTTLER)
  async template(
    @Param('kind', kindParam) kind: ImportKindValue,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { file, fileName } = await this.imports.template(kind);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(file);
  }

  /**
   * multipart/form-data: `kind`, `projectId?` and the file part `file`. A5: no transaction is open
   * while multer buffers the body (past 5 MB it refuses with 413 FILE_TOO_LARGE) or while the
   * workbook is parsed; the service opens one afterwards and re-checks the session in it. D-049: the
   * interceptor refuses a read-only company before multer runs; the service's check is the second line.
   */
  @Post()
  @TenantRateLimit(IMPORT_THROTTLER)
  @ManualTenantTransaction()
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: IMPORT_MAX_FILE_BYTES, files: 1, fields: 10 } }))
  upload(
    @UploadedFile() file: UploadedImportFile | undefined,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ): Promise<ImportJobDto> {
    const auth = req.auth;
    if (!auth) throw DomainException.unauthenticated();
    const body = uploadBody.transform(rawBody);
    return this.imports.upload(file, body.kind, body.projectId ?? null, {
      partial: TenantSessionCheck.contextFor(req, auth),
      auth,
      gate: { access: 'write', subscriptions: this.subscriptions },
    });
  }

  /** D-129: with neither `limit` nor `cursor`, the 50 newest as a bare array; with either, `{ imports, nextCursor }`. */
  @Get()
  list(@Query(new ZodValidationPipe(pageQuerySchema)) query: PageQuery): Promise<ImportJobListItem[] | ImportJobPage> {
    return this.imports.list(query);
  }

  /** The job's stored rows with an Issues column in the caller's language; re-uploads after fixing. */
  @Get(':id/issues.xlsx')
  @SubscriptionExport()
  @TenantRateLimit(EXPORT_THROTTLER)
  async issues(@Param('id', idParam) id: string, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const { file, fileName } = await this.imports.issueReport(id);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(file);
  }

  @Get(':id')
  get(@Param('id', idParam) id: string): Promise<ImportJobDto> {
    return this.imports.get(id);
  }

  @Post(':id/commit')
  @TenantRateLimit(IMPORT_THROTTLER)
  @HttpCode(200)
  @TenantTransactionTimeout(COMMIT_TX_TIMEOUT_MS)
  commit(
    @Param('id', idParam) id: string,
    @Body(new ZodValidationPipe(importCommitBodySchema)) body: ImportCommitBody,
  ): Promise<ImportJobDto> {
    return this.imports.commit(id, body.acceptNegative ?? false, body.negativeKey);
  }

  /**
   * O1 (D-121): undo a COMMITTED job within 7 x 24 hours, all or nothing (`ImportsService.undo`). A write: refused
   * while read-only (D-049), on the import bucket, with the commit's transaction budget.
   */
  @Post(':id/undo')
  @TenantRateLimit(IMPORT_THROTTLER)
  @HttpCode(200)
  @TenantTransactionTimeout(COMMIT_TX_TIMEOUT_MS)
  undo(
    @Param('id', idParam) id: string,
    @Body(new ZodValidationPipe(importUndoSchema)) body: ImportUndoBody,
  ): Promise<ImportJobDto> {
    return this.imports.undo(id, body);
  }
}
