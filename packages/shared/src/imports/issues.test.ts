import { describe, expect, it } from 'vitest';
import { ImportIssueCode } from '../enums';
import { importIssueSchema, importJobDtoSchema } from './issues';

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
    };
    expect(importJobDtoSchema.safeParse(job).success).toBe(true);
    expect(importJobDtoSchema.safeParse({ ...job, status: 'DONE' }).success).toBe(false);
  });
});
