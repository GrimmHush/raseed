import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CustomFieldEntity, MovementType } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { CustomFieldsService } from '../custom-fields/custom-fields.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { callerLocale } from '../reports/caller-locale';
import type { PrintableReport } from '../reports/pdf/report.template';
import { TransfersService } from '../transfers/transfers.service';
import { movementNote, transferNote } from './note.view';

const LINE_SELECT = {
  id: true,
  type: true,
  voided: true,
  documentId: true,
  replacesMovementId: true,
  occurredAt: true,
  project: { select: { id: true, name: true } },
  item: { select: { code: true, nameEn: true, nameAr: true, unit: true } },
  qty: true,
  supplier: true,
  docNo: true,
  block: true,
  floor: true,
  apartment: true,
  element: true,
  supervisor: true,
  customFields: true,
} satisfies Prisma.MovementSelect;

/** A note ready to print, and what names its file. */
export interface PrintedNote {
  report: PrintableReport;
  kind: 'receipt' | 'issue' | 'transfer';
  /** The document's id where the entry has several lines, else the movement's or the transfer's own. */
  id: string;
  project: { id: string; name: string };
  timezone: string;
}

/**
 * An entry's rows in the order they were first recorded: a correction is a new row, and takes the place of the line it
 * corrects, so the lines of a reprint can be checked against those of the first paper. `rows` come oldest first.
 */
export function inFirstOrder<T extends { id: string; replacesMovementId: string | null }>(rows: readonly T[]): T[] {
  const place = new Map<string, number>();
  rows.forEach((r, i) => place.set(r.id, (r.replacesMovementId === null ? undefined : place.get(r.replacesMovementId)) ?? i));
  return [...rows].sort((a, b) => place.get(a.id)! - place.get(b.id)!);
}

/** Reads what a printed note shows (M38, D-244), for whoever may read the entry itself. */
@Injectable()
export class NotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly fields: CustomFieldsService,
    private readonly transfers: TransfersService,
  ) {}

  /** The receipt or issue `id` belongs to, with all its lines. Any other type of movement has no note: NOT_FOUND. */
  async movement(id: string): Promise<PrintedNote> {
    const one = await this.prisma.db.movement.findFirst({ where: { id }, select: LINE_SELECT });
    if (!one) throw DomainException.notFound('movement');
    // The item card's rule (D-031): whoever reads the row there may print it.
    await this.projects.resolveReadScope(one.project.id);
    const { type } = one;
    if (type !== MovementType.RECEIPT && type !== MovementType.ISSUE) throw DomainException.notFound('note');

    const all =
      one.documentId === null
        ? [one]
        : await this.prisma.db.movement.findMany({
            where: { documentId: one.documentId, type },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: LINE_SELECT,
          });
    // What still counts; a line voided and entered again is its replacement. An entry voided whole prints as it last
    // was, marked: a line that was corrected first is its replacement there too.
    const replaced = new Set(all.map((l) => l.replacesMovementId));
    const live = all.filter((l) => !l.voided);
    const voided = live.length === 0;
    const lines = inFirstOrder(all).filter((l) => (voided ? !replaced.has(l.id) : !l.voided));
    const { timezone } = await this.prisma.db.company.findFirstOrThrow({ select: { timezone: true } });
    const report = movementNote({
      id: one.documentId ?? one.id,
      type,
      project: one.project.name,
      lines: lines.map((l) => ({ ...l, qty: l.qty.toString(), occurredAt: l.occurredAt.toISOString() })),
      voided,
      changed: one.replacesMovementId !== null || live.length < all.length,
      customFields: await this.fields.listActive(CustomFieldEntity.MOVEMENT),
      locale: await callerLocale(this.prisma),
      timezone,
      generatedAt: new Date().toISOString(),
    });
    return { report, kind: type === MovementType.RECEIPT ? 'receipt' : 'issue', id: one.documentId ?? one.id, project: one.project, timezone };
  }

  /** The transfer's note, for whoever may open the transfer. */
  async transfer(id: string): Promise<PrintedNote> {
    const view = await this.transfers.detail(id);
    const { timezone } = await this.prisma.db.company.findFirstOrThrow({ select: { timezone: true } });
    const report = transferNote({
      id,
      from: view.from.name,
      to: view.to.name,
      status: view.status,
      occurredAt: view.occurredAt,
      receivedAt: view.receivedAt,
      docNo: view.docNo,
      note: view.note,
      dispatchedBy: view.dispatchedBy.name,
      lines: view.lines.map((l) => ({ item: l.item, qty: l.sentQty, receivedQty: l.receivedQty })),
      locale: await callerLocale(this.prisma),
      timezone,
      generatedAt: new Date().toISOString(),
    });
    return { report, kind: 'transfer', id, project: view.from, timezone };
  }
}
