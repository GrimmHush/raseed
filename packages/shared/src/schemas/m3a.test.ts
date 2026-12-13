import { describe, expect, it } from 'vitest';
import {
  ASSET_TOTAL_QTY_MAX,
  assignAssetSchema,
  createAssetSchema,
  createPlanLineSchema,
  planProjectQuerySchema,
  updateAssetSchema,
  updateCompanySchema,
  upsertItemMinSchema,
} from '../index';

const id = '11111111-1111-4111-8111-111111111111';

describe('M3a schemas', () => {
  it('assignAssetSchema needs a project or a person', () => {
    const base = { qty: 1, issuedAt: '2026-01-01T00:00:00Z' };
    expect(assignAssetSchema.safeParse(base).success).toBe(false);
    expect(assignAssetSchema.safeParse({ ...base, personName: 'Ali' }).success).toBe(true);
    expect(assignAssetSchema.safeParse({ ...base, projectId: id }).success).toBe(true);
  });
  it('assignAssetSchema takes a real calendar day as expectedReturn, never 2026-02-30', () => {
    const base = { qty: 1, issuedAt: '2026-01-01T00:00:00Z', personName: 'Ali' };
    expect(assignAssetSchema.safeParse({ ...base, expectedReturn: '2026-02-28' }).success).toBe(true);
    expect(assignAssetSchema.safeParse({ ...base, expectedReturn: '2026-02-30' }).success).toBe(false);
    expect(assignAssetSchema.safeParse({ ...base, expectedReturn: '2026-13-01' }).success).toBe(false);
    expect(assignAssetSchema.safeParse({ ...base, expectedReturn: '2026-2-1' }).success).toBe(false);
  });
  it('updateCompanySchema refuses an unknown timezone', () => {
    expect(updateCompanySchema.safeParse({ timezone: 'Mars/Base' }).success).toBe(false);
    expect(updateCompanySchema.safeParse({ timezone: 'Africa/Nairobi' }).success).toBe(true);
    expect(updateCompanySchema.safeParse({ expiryAlertDays: 0 }).success).toBe(false);
  });
  it('updateCompanySchema takes only KES, EGP, TRY or USD as currency', () => {
    for (const currency of ['KES', 'EGP', 'TRY', 'USD']) expect(updateCompanySchema.safeParse({ currency }).success).toBe(true);
    for (const currency of ['EUR', 'kes', '', null]) expect(updateCompanySchema.safeParse({ currency }).success).toBe(false);
  });
  it('createPlanLineSchema needs a positive qty', () => {
    const b = { projectId: id, itemId: id };
    expect(createPlanLineSchema.safeParse({ ...b, plannedQty: '0' }).success).toBe(false);
    expect(createPlanLineSchema.safeParse({ ...b, plannedQty: '5.5' }).success).toBe(true);
  });
  it('upsertItemMinSchema accepts null', () => {
    expect(upsertItemMinSchema.safeParse({ projectId: id, itemId: id, minQty: null }).success).toBe(true);
  });
  it('createAssetSchema validates', () => {
    expect(createAssetSchema.safeParse({ name: 'Drill', unitPrice: '10', totalQty: 2 }).success).toBe(true);
    expect(createAssetSchema.safeParse({ name: 'Drill', unitPrice: '10', totalQty: -1 }).success).toBe(false);
    // Asset.totalQty is int4: past the cap the database would refuse it with a 500.
    expect(createAssetSchema.safeParse({ name: 'Drill', unitPrice: '10', totalQty: 1_000_000 }).success).toBe(true);
    expect(createAssetSchema.safeParse({ name: 'Drill', unitPrice: '10', totalQty: 1_000_001 }).success).toBe(false);
    expect(createAssetSchema.safeParse({ name: 'Drill', unitPrice: '10', totalQty: 3_000_000_000 }).success).toBe(false);
  });
  it('updateAssetSchema carries the active flag (deactivate and reactivate)', () => {
    expect(updateAssetSchema.parse({ active: false })).toEqual({ active: false });
    expect(updateAssetSchema.safeParse({ active: 'no' }).success).toBe(false);
    expect('active' in createAssetSchema.parse({ name: 'Drill', unitPrice: '10', totalQty: 2, active: false })).toBe(false);
  });
  // audit-10 item 3: one boundary each for the caps added in M14.
  it('createAssetSchema and updateAssetSchema take a 100-character serial number and refuse 101', () => {
    const asset = (serial: string) => ({ name: 'Drill', unitPrice: '10', totalQty: 2, serialNumbers: [serial] });
    expect(createAssetSchema.safeParse(asset('S'.repeat(100))).success).toBe(true);
    const over = createAssetSchema.safeParse(asset('S'.repeat(101)));
    expect(over.error?.issues.map((i) => [i.code, i.path])).toEqual([['too_big', ['serialNumbers', 0]]]);
    expect(updateAssetSchema.safeParse({ serialNumbers: ['S'.repeat(101)] }).success).toBe(false);
  });
  it('assignAssetSchema caps qty at ASSET_TOTAL_QTY_MAX', () => {
    const base = { issuedAt: '2026-01-01T00:00:00Z', personName: 'Ali' };
    expect(assignAssetSchema.safeParse({ ...base, qty: ASSET_TOTAL_QTY_MAX }).success).toBe(true);
    const over = assignAssetSchema.safeParse({ ...base, qty: ASSET_TOTAL_QTY_MAX + 1 });
    expect(over.error?.issues.map((i) => [i.code, i.path])).toEqual([['too_big', ['qty']]]);
  });
  it('updateCompanySchema caps timezone at 64 characters before the zone lookup', () => {
    // The zone lookup alone refuses junk too, so the cap is told apart by its own too_big issue.
    expect(updateCompanySchema.safeParse({ timezone: 'America/Argentina/ComodRivadavia' }).success).toBe(true);
    const over = updateCompanySchema.safeParse({ timezone: 'A'.repeat(65) });
    expect(over.error?.issues.map((i) => i.code)).toContain('too_big');
    expect(over.error?.issues.find((i) => i.code === 'too_big')?.path).toEqual(['timezone']);
  });
  it('planProjectQuerySchema needs a project uuid', () => {
    expect(planProjectQuerySchema.safeParse({ projectId: id }).success).toBe(true);
    expect(planProjectQuerySchema.safeParse({ projectId: 'nope' }).success).toBe(false);
    expect(planProjectQuerySchema.safeParse({}).success).toBe(false);
  });
});
