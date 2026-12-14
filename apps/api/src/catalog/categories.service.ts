import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ERROR_CODES, type CreateCategoryInput, type UpdateCategoryInput } from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { DomainException } from '../common/errors/domain.exception';
import { BUMP_VERSION, expectVersion, staleWrite } from '../common/errors/stale-write';
import { PrismaService } from '../prisma/prisma.service';
import { tenantCreate } from '../tenancy/tenant-create';
import { isCheckViolation, isUniqueViolation, nameRequired } from './catalog-errors';

const CATEGORY_SELECT = {
  id: true,
  nameEn: true,
  nameAr: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CategorySelect;

const NAME_FIELDS = ['nameEn', 'nameAr'] as const;

@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Both names are returned; which one to show is a presentation decision (HANDOVER section 12). */
  list() {
    return this.prisma.db.category.findMany({
      select: CATEGORY_SELECT,
      orderBy: [{ nameEn: 'asc' }, { nameAr: 'asc' }, { id: 'asc' }],
    });
  }

  async create(input: CreateCategoryInput) {
    let category;
    try {
      category = await this.prisma.db.category.create({
        data: tenantCreate<Prisma.CategoryUncheckedCreateInput>({
          nameEn: input.nameEn ?? null,
          nameAr: input.nameAr ?? null,
        }),
        select: CATEGORY_SELECT,
      });
    } catch (error) {
      throw this.translate(error);
    }
    await this.audit.record({
      action: 'CATEGORY_CREATED',
      entity: 'Category',
      entityId: category.id,
      after: { nameEn: category.nameEn, nameAr: category.nameAr },
    });
    return category;
  }

  async update(id: string, input: UpdateCategoryInput) {
    // Categories are never deleted, so this read cannot go stale in a way that matters: it only
    // chooses which fields differ. The CHECK and the unique indexes decide under the write itself.
    const before = await this.find(id);

    const data: Record<string, string | null> = {};
    const previous: Record<string, string | null> = {};
    for (const key of NAME_FIELDS) {
      const value = input[key];
      if (value === undefined || value === before[key]) continue;
      data[key] = value;
      previous[key] = before[key];
    }
    // O8 (D-128): nothing to change writes nothing, but an outdated copy is refused all the same.
    if (Object.keys(data).length === 0) {
      if (input.version !== undefined && input.version !== before.version) throw staleWrite(before);
      return before;
    }

    let count;
    try {
      ({ count } = await this.prisma.db.category.updateMany({
        where: { id, ...expectVersion(input.version) },
        data: { ...data, ...BUMP_VERSION },
      }));
    } catch (error) {
      throw this.translate(error);
    }
    if (count === 0) throw staleWrite(await this.find(id));
    await this.audit.record({ action: 'CATEGORY_UPDATED', entity: 'Category', entityId: id, before: previous, after: data });
    return this.find(id);
  }

  private async find(id: string) {
    const category = await this.prisma.db.category.findFirst({ where: { id }, select: CATEGORY_SELECT });
    if (!category) throw DomainException.notFound('category');
    return category;
  }

  /**
   * Two single-column unique indexes (nameEn, nameAr), either of which can be the one tripped, and
   * Prisma's meta.target is null here (docs/DECISIONS.md D-004). Both names being unique per company
   * means any P2002 on a category write is a taken name.
   */
  private translate(error: unknown): unknown {
    if (isUniqueViolation(error)) return DomainException.conflict(ERROR_CODES.CATEGORY_NAME_TAKEN);
    if (isCheckViolation(error, 'categories_has_a_name')) return nameRequired();
    return error;
  }
}
