import { describe, expect, it } from 'vitest';
import {
  DASHBOARD_MOVER_DAYS,
  ERROR_CODES,
  dashboardQuerySchema,
  reportQuerySchema,
  PERIOD_REPORTS,
  ReportId,
  reportQuerySchemaFor,
  isPeriodReport,
  reportsFor,
} from '../index';

const id = '11111111-1111-4111-8111-111111111111';

describe('report query schema', () => {
  it('requires from/to for MOVERS', () => {
    expect(reportQuerySchemaFor(ReportId.MOVERS).safeParse({}).success).toBe(false);
    expect(reportQuerySchemaFor(ReportId.MOVERS).safeParse({ from: '2026-01-01' }).success).toBe(false);
    expect(
      reportQuerySchemaFor(ReportId.MOVERS).safeParse({ from: '2026-01-01', to: '2026-01-31' }).success,
    ).toBe(true);
  });
  it('does not require a period for STOCK_ON_HAND', () => {
    expect(reportQuerySchemaFor(ReportId.STOCK_ON_HAND).safeParse({}).success).toBe(true);
    expect(reportQuerySchemaFor(ReportId.STOCK_ON_HAND).safeParse({ projectId: id }).success).toBe(true);
  });
  it('knows which reports are period-based', () => {
    expect([...PERIOD_REPORTS].sort()).toEqual(
      ['ASSET_ASSIGNMENTS', 'AUDIT_LOG', 'CONSUMPTION', 'MOVERS', 'PURCHASES', 'RETURNS', 'TRANSFERS'],
    );
    expect(isPeriodReport(ReportId.PLAN_VS_ACTUAL)).toBe(false);
    expect(isPeriodReport(ReportId.ASSETS)).toBe(false);
    expect(isPeriodReport(ReportId.ASSET_ASSIGNMENTS)).toBe(true);
  });
  it('refuses from after to', () => {
    const r = reportQuerySchemaFor(ReportId.STOCK_VALUATION).safeParse({ from: '2026-02-01', to: '2026-01-01' });
    expect(r.success).toBe(false);
  });
  it('requires from and to for every period report', () => {
    for (const r of PERIOD_REPORTS) {
      const sch = reportQuerySchemaFor(r);
      expect(sch.safeParse({}).success).toBe(false);
      expect(sch.safeParse({ from: '2026-01-01' }).success).toBe(false);
      expect(sch.safeParse({ to: '2026-01-01' }).success).toBe(false);
      expect(sch.safeParse({ from: '2026-01-01', to: '2026-01-02' }).success).toBe(true);
      expect(sch.safeParse({ from: '2026-02-01', to: '2026-01-01' }).success).toBe(false);
    }
  });
  it('refuses from after to without a report id, and names the window', () => {
    expect(reportQuerySchema.safeParse({ from: '2026-02-01', to: '2026-01-01' }).success).toBe(false);
    expect(DASHBOARD_MOVER_DAYS).toBe(30);
  });
  it('refuses an impossible day', () => {
    expect(reportQuerySchemaFor(ReportId.STOCK_VALUATION).safeParse({ from: '2026-02-30' }).success).toBe(false);
    expect(reportQuerySchemaFor(ReportId.AUDIT_LOG).safeParse({ from: '2026-02-30', to: '2026-03-01' }).success).toBe(false);
  });
  it('refuses a non-uuid project', () => {
    expect(reportQuerySchemaFor(ReportId.STOCK_ON_HAND).safeParse({ projectId: 'x' }).success).toBe(false);
  });
  it('declares the error codes', () => {
    expect(ERROR_CODES.REPORT_TOO_LARGE).toBe('REPORT_TOO_LARGE');
    expect(ERROR_CODES.EXPORT_FAILED).toBe('EXPORT_FAILED');
  });
});

describe('dashboard query schema (M23 T9)', () => {
  it('an empty query is valid', () => {
    expect(dashboardQuerySchema.safeParse({}).success).toBe(true);
  });
  it('the dashboard query takes both days or neither', () => {
    expect(dashboardQuerySchema.safeParse({ from: '2026-01-01', to: '2026-01-31' }).success).toBe(true);
    const noTo = dashboardQuerySchema.safeParse({ from: '2026-01-01' });
    expect(noTo.success ? [] : noTo.error.issues.map((i) => i.path.join('.'))).toEqual(['to']);
    const noFrom = dashboardQuerySchema.safeParse({ to: '2026-01-01' });
    expect(noFrom.success ? [] : noFrom.error.issues.map((i) => i.path.join('.'))).toEqual(['from']);
    expect(dashboardQuerySchema.safeParse({ from: '2026-02-30', to: '2026-03-01' }).success).toBe(false);
  });
  it('refuses from after to', () => {
    expect(dashboardQuerySchema.safeParse({ from: '2026-02-01', to: '2026-01-01' }).success).toBe(false);
    expect(dashboardQuerySchema.safeParse({ from: '2026-01-01', to: '2026-01-01' }).success).toBe(true);
  });
});

describe('REPORT_ROLES (D-031)', () => {
  it('hides the audit log from everyone but management, and valuation from storekeepers', () => {
    expect(reportsFor('STOREKEEPER')).toEqual(['STOCK_ON_HAND', 'PLAN_VS_ACTUAL', 'TRANSFERS', 'RETURNS']);
    expect(reportsFor('STORES_MANAGER')).not.toContain('AUDIT_LOG');
    for (const role of ['ACCOUNTANT', 'STORES_MANAGER', 'MANAGEMENT'] as const) expect(reportsFor(role)).toContain('PURCHASES');
    expect(reportsFor('MANAGEMENT')).toContain('AUDIT_LOG');
  });
});
