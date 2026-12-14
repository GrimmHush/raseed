import { describe, expect, it } from 'vitest';
import { ImportIssueCode } from '../enums';
import { importCommitBodySchema, importIssueSchema, importUndoSchema, importJobDtoSchema, importJobListItemSchema, importUploadBodySchema } from './issues';

describe('import issue schemas', () => {
  it('accepts an issue and rejects an unknown code', () => {
    expect(importIssueSchema.safeParse({ row: 0, column: null, code: 'ALREADY_IMPORTED', severity: 'ERROR' }).success).toBe(true);
    expect(importIssueSchema.safeParse({ row: 3, column: 'qty', code: 'EXAMPLE_ROW_EDITED', severity: 'WARNING', value: 'x' }).success).toBe(true);
    expect(importIssueSchema.safeParse({ row: 3, column: 'qty', code: 'NOPE', severity: 'ERROR' }).success).toBe(false);
    expect(Object.values(ImportIssueCode)).toContain('NEGATIVE_BALANCE');
  });

  it('accepts a job dto', () => {
    const job = {
      id: '8f6c1b0e-6a54-4c43-9b5f-0a6a3f3a9a11',
      kind: 'ITEMS',
      projectId: null,
      status: 'VALIDATED',
      fileName: 'items.xlsx',
      rowCount: 2,
      issues: [],
      summary: null,
      createdAt: '2026-12-03T10:00:00.000Z',
      createdById: '8f6c1b0e-6a54-4c43-9b5f-0a6a3f3a9a12',
      committedAt: null,
      committedById: null,
      reversedAt: null,
      reversedById: null,
      negativeKey: null,
    };
    expect(importJobDtoSchema.safeParse(job).success).toBe(true);
    expect(importJobDtoSchema.safeParse({ ...job, negativeKey: 'a'.repeat(64) }).success).toBe(true);
    expect(importJobDtoSchema.safeParse({ ...job, negativeKey: undefined }).success).toBe(false);
    expect(importJobDtoSchema.safeParse({ ...job, status: 'DONE' }).success).toBe(false);
    // C24: a REVERSED job carries its reversal.
    const reversed = { ...job, status: 'REVERSED', committedAt: job.createdAt, committedById: job.createdById, reversedAt: job.createdAt, reversedById: job.createdById };
    expect(importJobDtoSchema.safeParse(reversed).success).toBe(true);
  });

  it('a list item carries counts, never issues', () => {
    const item = {
      id: '8f6c1b0e-6a54-4c43-9b5f-0a6a3f3a9a11', kind: 'ITEMS', projectId: null, status: 'INVALID', fileName: 'a.xlsx', rowCount: 2,
      summary: null, createdAt: '2026-12-03T10:00:00.000Z', createdById: '8f6c1b0e-6a54-4c43-9b5f-0a6a3f3a9a12',
      committedAt: null, committedById: null, reversedAt: null, reversedById: null, errorCount: 1, warningCount: 0,
    };
    expect(importJobListItemSchema.parse(item)).toEqual(item);
    expect(importJobListItemSchema.parse({ ...item, issues: [] })).not.toHaveProperty('issues');
    expect(importJobListItemSchema.parse({ ...item, negativeKey: null })).not.toHaveProperty('negativeKey');
    expect(importJobListItemSchema.safeParse({ ...item, errorCount: -1 }).success).toBe(false);
  });

  it('reads the multipart upload fields: an empty projectId is none, an unknown field is refused', () => {
    expect(importUploadBodySchema.parse({ kind: 'ITEMS', projectId: '' })).toEqual({ kind: 'ITEMS' });
    expect(importUploadBodySchema.safeParse({ kind: 'MOVEMENTS', projectId: '8f6c1b0e-6a54-4c43-9b5f-0a6a3f3a9a11' }).success).toBe(true);
    expect(importUploadBodySchema.safeParse({ kind: 'TRANSFERS' }).success).toBe(false);
    expect(importUploadBodySchema.safeParse({ kind: 'ITEMS', projectId: 'nope' }).success).toBe(false);
    expect(importUploadBodySchema.safeParse({ kind: 'ITEMS', extra: '1' }).success).toBe(false);
  });

  it('reads the commit body', () => {
    expect(importCommitBodySchema.parse({})).toEqual({});
    const key = 'ab'.repeat(32);
    expect(importCommitBodySchema.parse({ acceptNegative: true, negativeKey: key })).toEqual({ acceptNegative: true, negativeKey: key });
    expect(importCommitBodySchema.parse({ acceptNegative: false })).toEqual({ acceptNegative: false });
    // Ruling T6-c: an acknowledgement names the set it acknowledges.
    expect(importCommitBodySchema.safeParse({ acceptNegative: true }).success).toBe(false);
    expect(importCommitBodySchema.safeParse({ acceptNegative: true, negativeKey: 'nope' }).success).toBe(false);
    expect(importCommitBodySchema.safeParse({ acceptNegative: 'yes' }).success).toBe(false);
    expect(importCommitBodySchema.safeParse({ acceptNegative: true, force: true }).success).toBe(false);
  });

  it('reads the undo body: a reason of 1 to 500 characters after trimming, deactivateItems optional (D-121)', () => {
    expect(importUndoSchema.parse({ reason: '  wrong file  ' })).toEqual({ reason: 'wrong file' });
    expect(importUndoSchema.parse({ reason: 'x', deactivateItems: true })).toEqual({ reason: 'x', deactivateItems: true });
    expect(importUndoSchema.safeParse({ reason: 'x'.repeat(500) }).success).toBe(true);
    expect(importUndoSchema.safeParse({ reason: 'x'.repeat(501) }).success).toBe(false);
    expect(importUndoSchema.safeParse({ reason: '   ' }).success).toBe(false);
    expect(importUndoSchema.safeParse({}).success).toBe(false);
    expect(importUndoSchema.safeParse({ reason: 'x', deactivateItems: 'yes' }).success).toBe(false);
    expect(importUndoSchema.safeParse({ reason: 'x', force: true }).success).toBe(false);
  });
});
