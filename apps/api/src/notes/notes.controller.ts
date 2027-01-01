import { Controller, Get, Param } from '@nestjs/common';
import { dayInZone } from '@raseed/shared';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { AnyTenantRole } from '../auth/decorators/roles.decorator';
import { SubscriptionExport } from '../billing/subscription-access.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { EXPORT_THROTTLER, TenantRateLimit } from '../common/throttle/tenant-throttle';
import type { DeferredFile } from '../reports/pdf/after-commit';
import { PdfRenderer, exportFileName } from '../reports/pdf.renderer';
import type { AuditActionCode } from '../reports/report-labels';
import { noteReference } from './note.view';
import { NotesService, type PrintedNote } from './notes.service';

const idParam = new ZodValidationPipe(z.string().uuid());

/**
 * M38 (D-244): the paper that goes with the goods, to be signed. Open to every role that may read the entry, which the
 * service decides; a file like the others, so a read-only company is refused and the export rate limit applies.
 */
@Controller()
export class NotesController {
  constructor(
    private readonly notes: NotesService,
    private readonly pdf: PdfRenderer,
    private readonly audit: AuditService,
  ) {}

  @Get('movements/:id/note.pdf')
  @AnyTenantRole()
  @SubscriptionExport()
  @TenantRateLimit(EXPORT_THROTTLER)
  async movement(@Param('id', idParam) id: string): Promise<DeferredFile> {
    return this.printed(await this.notes.movement(id), 'Movement', id);
  }

  @Get('transfers/:id/note.pdf')
  @AnyTenantRole()
  @SubscriptionExport()
  @TenantRateLimit(EXPORT_THROTTLER)
  async transfer(@Param('id', idParam) id: string): Promise<DeferredFile> {
    return this.printed(await this.notes.transfer(id), 'Transfer', id);
  }

  /** One NOTE_EXPORTED row, after the read (a refused note writes none) and before the render. */
  private async printed({ report, kind, id, project, timezone }: PrintedNote, entity: 'Movement' | 'Transfer', entityId: string) {
    const reference = noteReference(id);
    await this.audit.record({
      action: 'NOTE_EXPORTED' satisfies AuditActionCode,
      entity,
      entityId,
      after: { kind, reference },
    });
    return this.pdf.prepare(report, exportFileName(`${kind}-note-${reference}`, project.name, project.id, dayInZone(report.generatedAt, timezone), 'pdf'));
  }
}
