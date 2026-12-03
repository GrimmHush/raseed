import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ERROR_CODES,
  MAX_FIELD_DEFINITIONS,
  optionsProblem,
  type CreateFieldDefinitionInput,
  type CustomFieldEntityValue,
  type FieldDefinitionDto,
  type UpdateFieldDefinitionInput,
} from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { isUniqueViolation } from '../catalog/catalog-errors';
import { DomainException } from '../common/errors/domain.exception';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { PrismaService } from '../prisma/prisma.service';
import { tenantCreate } from '../tenancy/tenant-create';
import { validateCustomFields } from './validate-custom-fields';

const SELECT = {
  id: true,
  entity: true,
  key: true,
  labelEn: true,
  labelAr: true,
  type: true,
  required: true,
  options: true,
  active: true,
  sortOrder: true,
} satisfies Prisma.FieldDefinitionSelect;

const ORDER: Prisma.FieldDefinitionOrderByWithRelationInput[] = [{ sortOrder: 'asc' }, { key: 'asc' }];

function invalid(path: string): DomainException {
  return new DomainException(ERROR_CODES.VALIDATION_FAILED, HttpStatus.UNPROCESSABLE_ENTITY, {
    fields: [{ path, code: 'custom' }],
  });
}

/** Company-defined custom fields (D-035). A definition is deactivated, never deleted. */
@Injectable()
export class CustomFieldsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
    private readonly audit: AuditService,
  ) {}

  /** Active and inactive, for Settings. */
  list(entity: CustomFieldEntityValue): Promise<FieldDefinitionDto[]> {
    return this.prisma.db.fieldDefinition.findMany({ where: { entity }, select: SELECT, orderBy: ORDER });
  }

  /** Only the definitions an entry screen offers and a value may name. */
  listActive(entity: CustomFieldEntityValue): Promise<FieldDefinitionDto[]> {
    return this.prisma.db.fieldDefinition.findMany({ where: { entity, active: true }, select: SELECT, orderBy: ORDER });
  }

  /**
   * Judges custom field values against the entity's active definitions (D-035). Returns what to
   * store (null for nothing), or throws 422 CUSTOM_FIELD_INVALID naming each offending key.
   */
  validate(
    entity: CustomFieldEntityValue,
    values: Record<string, string | null> | undefined,
    opts: { mode: 'create' },
  ): Promise<Record<string, string> | null>;
  /** An update keeps inactive definitions' stored values as they are, so those need not be strings. */
  validate(
    entity: CustomFieldEntityValue,
    values: Record<string, string | null> | undefined,
    opts: { mode: 'update'; stored?: Record<string, unknown> | null },
  ): Promise<Record<string, unknown> | null>;
  async validate(
    entity: CustomFieldEntityValue,
    values: Record<string, string | null> | undefined,
    opts: { mode: 'create' | 'update'; stored?: Record<string, unknown> | null },
  ): Promise<Record<string, unknown> | null> {
    // An update that sends no values cannot fail, so it skips the read.
    if (opts.mode === 'update' && values === undefined) return opts.stored ?? null;
    const result = validateCustomFields(await this.listActive(entity), values, opts);
    if (result.errors.length > 0) {
      throw new DomainException(ERROR_CODES.CUSTOM_FIELD_INVALID, HttpStatus.UNPROCESSABLE_ENTITY, {
        fields: result.errors,
      });
    }
    return result.values;
  }

  async create(input: CreateFieldDefinitionInput): Promise<FieldDefinitionDto> {
    // The count and the key check are taken under the company lock, as the seat limit is.
    await this.entitlements.lockCompany();
    const db = this.prisma.db;
    if ((await db.fieldDefinition.count({ where: { entity: input.entity } })) >= MAX_FIELD_DEFINITIONS) {
      throw DomainException.conflict(ERROR_CODES.CUSTOM_FIELD_LIMIT, { limit: MAX_FIELD_DEFINITIONS });
    }
    const taken = { entity: input.entity, key: input.key };
    if (await db.fieldDefinition.findFirst({ where: taken, select: { id: true } })) {
      throw DomainException.conflict(ERROR_CODES.CUSTOM_FIELD_KEY_TAKEN, taken);
    }
    let row: FieldDefinitionDto;
    try {
      row = await db.fieldDefinition.create({
        data: tenantCreate<Prisma.FieldDefinitionUncheckedCreateInput>({
          entity: input.entity,
          key: input.key,
          labelEn: input.labelEn ?? null,
          labelAr: input.labelAr ?? null,
          type: input.type,
          required: input.required ?? false,
          options: input.options ?? [],
          sortOrder: input.sortOrder ?? 0,
        }),
        select: SELECT,
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw DomainException.conflict(ERROR_CODES.CUSTOM_FIELD_KEY_TAKEN, taken);
      throw error;
    }
    await this.audit.record({ action: 'CUSTOM_FIELD_CREATED', entity: 'FieldDefinition', entityId: row.id, after: { ...row } });
    return row;
  }

  async update(id: string, input: UpdateFieldDefinitionInput): Promise<FieldDefinitionDto> {
    const db = this.prisma.db;
    const before = await db.fieldDefinition.findFirst({ where: { id }, select: SELECT });
    if (!before) throw DomainException.notFound('field definition');
    // The update schema cannot know the stored type, so options are judged here against it.
    if (input.options !== undefined && optionsProblem(before.type, input.options)) throw invalid('options');
    const labelEn = input.labelEn === undefined ? before.labelEn : input.labelEn;
    const labelAr = input.labelAr === undefined ? before.labelAr : input.labelAr;
    if (!labelEn && !labelAr) throw invalid('labelEn');
    const row = await db.fieldDefinition.update({
      where: { id },
      data: {
        labelEn,
        labelAr,
        ...(input.required !== undefined ? { required: input.required } : {}),
        ...(input.options !== undefined ? { options: input.options } : {}),
        ...(input.active !== undefined ? { active: input.active } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      },
      select: SELECT,
    });
    await this.audit.record({ action: 'CUSTOM_FIELD_UPDATED', entity: 'FieldDefinition', entityId: id, before, after: { ...row } });
    return row;
  }
}
