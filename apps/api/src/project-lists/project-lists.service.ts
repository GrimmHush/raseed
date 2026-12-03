import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ERROR_CODES,
  ProjectListKind,
  type CreateProjectListEntryInput,
  type ProjectListKindValue,
} from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { isUniqueViolation } from '../catalog/catalog-errors';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { tenantCreate } from '../tenancy/tenant-create';

export interface ProjectListEntryView {
  id: string;
  value: string;
}
export type ProjectLists = Record<ProjectListKindValue, ProjectListEntryView[]>;

/** The issue tags a project's lists constrain (D-025). Apartment stays free text. */
export type IssueTags = { block?: string; floor?: string; element?: string };

const TAG_KINDS: readonly [keyof IssueTags, ProjectListKindValue][] = [
  ['block', ProjectListKind.BLOCK],
  ['floor', ProjectListKind.FLOOR],
  ['element', ProjectListKind.ELEMENT],
];

/** A project's listed values per kind, as `loadTagLists` reads them for `matchTag`. */
export type TagLists = Record<ProjectListKindValue, string[]>;

/**
 * D-025, the one matching rule, pure. An empty list passes the value through; a non-empty one gives
 * the listed spelling of a case-insensitive match, or null when the value is not in the list.
 */
export function matchTag(list: readonly string[], value: string): string | null {
  if (list.length === 0) return value;
  const folded = value.toLowerCase();
  return list.find((listed) => listed.toLowerCase() === folded) ?? null;
}

@Injectable()
export class ProjectListsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly audit: AuditService,
  ) {}

  async list(projectId: string): Promise<ProjectLists> {
    await this.projects.assertCanAccess(projectId);
    const found = await this.prisma.db.project.findFirst({ where: { id: projectId }, select: { id: true } });
    if (!found) throw DomainException.notFound('project');
    return (await this.listsOf([projectId])).get(projectId)!;
  }

  /**
   * Several projects' lists in one query, each exactly as `list` returns it (D-045, the offline
   * reference snapshot). No access check: the caller passes only projects the reader reaches.
   */
  async listsOf(projectIds: readonly string[]): Promise<Map<string, ProjectLists>> {
    const out = new Map<string, ProjectLists>(projectIds.map((id) => [id, { BLOCK: [], FLOOR: [], ELEMENT: [] }]));
    if (projectIds.length === 0) return out;
    const rows = await this.prisma.db.projectListEntry.findMany({
      where: { projectId: { in: [...projectIds] } },
      select: { projectId: true, id: true, kind: true, value: true },
    });
    for (const row of rows) out.get(row.projectId)?.[row.kind].push({ id: row.id, value: row.value });
    for (const lists of out.values()) {
      for (const kind of Object.values(ProjectListKind)) {
        lists[kind].sort((a, b) => a.value.localeCompare(b.value) || a.id.localeCompare(b.id));
      }
    }
    return out;
  }

  async add(
    projectId: string,
    input: CreateProjectListEntryInput,
  ): Promise<ProjectListEntryView & { kind: ProjectListKindValue }> {
    await this.projects.assertCanAccess(projectId);
    await this.projects.assertWritable(projectId);
    let row;
    try {
      row = await this.prisma.db.projectListEntry.create({
        data: tenantCreate<Prisma.ProjectListEntryUncheckedCreateInput>({
          projectId,
          kind: input.kind,
          value: input.value,
        }),
        select: { id: true, kind: true, value: true },
      });
    } catch (error) {
      // The only unique index besides the primary keys is project_list_entries_unique, on
      // (projectId, kind, lower(value)); Prisma's meta.target is null here (D-004).
      if (isUniqueViolation(error)) {
        throw DomainException.conflict(ERROR_CODES.PROJECT_LIST_VALUE_TAKEN, { kind: input.kind, value: input.value });
      }
      throw error;
    }
    await this.audit.record({
      action: 'PROJECT_LIST_ADDED',
      entity: 'ProjectListEntry',
      entityId: row.id,
      after: { projectId, kind: row.kind, value: row.value },
    });
    return row;
  }

  /** Never touches movements: they keep the spelling they were stored with. */
  async remove(projectId: string, id: string): Promise<void> {
    await this.projects.assertCanAccess(projectId);
    await this.projects.assertWritable(projectId);
    const row = await this.prisma.db.projectListEntry.findFirst({
      where: { id, projectId },
      select: { id: true, kind: true, value: true },
    });
    if (!row) throw DomainException.notFound('projectListEntry');
    await this.prisma.db.projectListEntry.deleteMany({ where: { id, projectId } });
    await this.audit.record({
      action: 'PROJECT_LIST_REMOVED',
      entity: 'ProjectListEntry',
      entityId: id,
      before: { projectId, kind: row.kind, value: row.value },
    });
  }

  /**
   * D-025. Per kind: an empty list passes the value through; a non-empty one returns the listed
   * spelling of a case-insensitive match, or throws 422 TAG_NOT_IN_PROJECT_LIST. Absent stays absent.
   * Call after the scope check, before `entryFor`.
   */
  async normaliseIssueTags(projectId: string, tags: IssueTags): Promise<IssueTags> {
    const wanted = TAG_KINDS.filter(([field]) => tags[field] !== undefined);
    if (wanted.length === 0) return {};
    const rows = await this.prisma.db.projectListEntry.findMany({
      where: { projectId, kind: { in: wanted.map(([, kind]) => kind) } },
      select: { kind: true, value: true },
    });
    const out: IssueTags = {};
    for (const [field, kind] of wanted) {
      const value = tags[field] as string;
      const match = matchTag(
        rows.filter((r) => r.kind === kind).map((r) => r.value),
        value,
      );
      if (match === null) {
        throw new DomainException(ERROR_CODES.TAG_NOT_IN_PROJECT_LIST, HttpStatus.UNPROCESSABLE_ENTITY, { field, value });
      }
      out[field] = match;
    }
    return out;
  }

  /**
   * Every list of a project, read once, for callers that match many values (the imports, D-041).
   * No access check: the caller has already made it.
   */
  async loadTagLists(projectId: string): Promise<TagLists> {
    const rows = await this.prisma.db.projectListEntry.findMany({ where: { projectId }, select: { kind: true, value: true } });
    const out: TagLists = { BLOCK: [], FLOOR: [], ELEMENT: [] };
    for (const row of rows) out[row.kind].push(row.value);
    return out;
  }
}
