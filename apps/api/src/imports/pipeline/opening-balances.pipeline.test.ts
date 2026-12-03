import { zonedDayBounds, type ImportCell } from '@raseed/shared';
import type { ItemsService } from '../../catalog/items.service';
import type { MovementsService } from '../../movements/movements.service';
import type { PrismaService } from '../../prisma/prisma.service';
import { ledgerKey, type LedgerRow, type ValuationService } from '../../valuation/valuation.service';
import { hasLiveOpeningBalance, openingBalanceColumn, OpeningBalancesImportPipeline } from './opening-balances.pipeline';
import type { ImportPipelineRegistry } from './registry';
import type { ParsedRow, PipelineContext } from './types';

const P = '11111111-1111-4111-8111-111111111111';
const CEM = '22222222-2222-4222-8222-222222222222';
const TIL = '33333333-3333-4333-8333-333333333333';
const TZ = 'Africa/Nairobi';

const s = (v: string): ImportCell => ({ t: 's', v });
const n = (v: number): ImportCell => ({ t: 'n', v });
function row(r: number, itemCode: ImportCell, qty: ImportCell, unitCost: ImportCell, date: ImportCell = null): ParsedRow {
  return { row: r, cells: { itemCode, qty, unitCost, date }, custom: {} };
}
function stored(type: string, voided = false): LedgerRow {
  return {
    id: `m-${type}-${voided}`, type, direction: 'IN', qty: '5', unitPrice: '1', pricePending: false, sourceUnitCost: null, voided,
    voidsMovementId: null, sourceMovementId: null, occurredAt: new Date('2026-07-01T09:00:00Z'), createdAt: new Date('2026-07-01T09:00:00Z'),
    unitCost: '1', totalValue: '5',
  } as unknown as LedgerRow;
}

function pipeline(ledgers: Record<string, LedgerRow[]> = {}) {
  const items = [
    { id: CEM, code: 'CEM-001', active: true },
    { id: TIL, code: 'TIL-002', active: true },
  ];
  const readLedgers = jest.fn(async () => new Map(Object.entries(ledgers).map(([itemId, rows]) => [ledgerKey({ projectId: P, itemId }), rows])));
  const p = new OpeningBalancesImportPipeline(
    { db: { company: { findFirstOrThrow: async () => ({ timezone: TZ }) } } } as unknown as PrismaService,
    { register: () => undefined } as unknown as ImportPipelineRegistry,
    { findByCodes: async (codes: string[]) => items.filter((i) => codes.includes(i.code)) } as unknown as ItemsService,
    {} as MovementsService,
    { readLedgers } as unknown as ValuationService,
  );
  return { p, readLedgers };
}

const ctx = (createdAt: Date, extra: Partial<PipelineContext> = {}): PipelineContext => ({
  jobId: 'job-1', projectId: P, date1904: false, acceptNegative: false, createdAt, ...extra,
});

describe('openingBalanceColumn', () => {
  it('names the template column a createOpeningBalanceSchema path refers to', () => {
    expect(openingBalanceColumn(['occurredAt'])).toBe('date');
    expect(openingBalanceColumn(['itemId'])).toBe('itemCode');
    expect(openingBalanceColumn(['projectId'])).toBeNull();
    expect(openingBalanceColumn(['unitCost'])).toBe('unitCost');
    expect(openingBalanceColumn(['qty'])).toBe('qty');
  });
});

describe('hasLiveOpeningBalance', () => {
  it('counts an opening balance that is not voided; other movements and voided ones do not', () => {
    expect(hasLiveOpeningBalance([stored('RECEIPT'), stored('OPENING_BALANCE')])).toBe(true);
    expect(hasLiveOpeningBalance([stored('OPENING_BALANCE', true), stored('VOID')])).toBe(false);
    expect(hasLiveOpeningBalance([stored('RECEIPT'), stored('ISSUE')])).toBe(false);
    expect(hasLiveOpeningBalance([])).toBe(false);
  });
});

describe('OpeningBalancesImportPipeline.validate (D-041, A1)', () => {
  it('a blank date is the job createdAt company day, at day start + the row position', async () => {
    // 21:30 UTC on 2 Aug is 3 Aug in Nairobi (UTC+3): the company day, not the UTC one.
    const createdAt = new Date('2026-08-02T21:30:00Z');
    const { p } = pipeline();
    const { issues, plan } = await p.validate([row(2, s('CEM-001'), n(10), s('2.5')), row(3, s('til-002'), s('٤'), n(1), s('1/8/2026'))], ctx(createdAt));
    expect(issues).toEqual([]);
    expect(plan.rows.map((m) => [m.entry.type, m.entry.input.itemId, m.entry.input.qty, m.entry.input.occurredAt.getTime()])).toEqual([
      ['OPENING_BALANCE', CEM, '10', zonedDayBounds('2026-08-03', TZ).start.getTime() + 1],
      ['OPENING_BALANCE', TIL, '4', zonedDayBounds('2026-08-01', TZ).start.getTime() + 2],
    ]);
    expect(plan.keys).toEqual([{ projectId: P, itemId: CEM }, { projectId: P, itemId: TIL }]);
  });

  it('a live opening balance is ALREADY_EXISTS, a voided one is not, and a repeat is DUPLICATE_IN_FILE', async () => {
    const { p, readLedgers } = pipeline({ [CEM]: [stored('RECEIPT'), stored('OPENING_BALANCE')], [TIL]: [stored('OPENING_BALANCE', true)] });
    const { issues, plan } = await p.validate(
      [row(2, s('CEM-001'), n(1), n(1)), row(3, s('TIL-002'), n(1), n(1)), row(4, s('til-002'), n(2), n(1))],
      ctx(new Date('2026-08-02T09:00:00Z')),
    );
    expect(issues.map((i) => [i.row, i.column, i.code, i.detail])).toEqual([
      [2, 'itemCode', 'ALREADY_EXISTS', undefined],
      [4, 'itemCode', 'DUPLICATE_IN_FILE', { firstRow: 3 }],
    ]);
    expect(plan.rows.map((m) => m.entry.input.itemId)).toEqual([TIL]);
    // One read of every named item's ledger.
    expect(readLedgers).toHaveBeenCalledTimes(1);
  });

  it('at commit, refuses to plan on an item whose ledger was not locked', async () => {
    const { p } = pipeline();
    await expect(p.validate([row(2, s('CEM-001'), n(1), n(1))], ctx(new Date(), { lockedItemIds: new Set([TIL]) }))).rejects.toThrow(/not locked/);
  });
});
