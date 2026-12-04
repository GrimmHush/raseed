import * as Db from '@prisma/client';
import * as Shared from '@raseed/shared';

// schema.prisma declares its enums a second time, beside packages/shared/src/enums.ts. Nothing
// at compile time ties the two: a value added to one and not the other surfaces only when a row
// carrying it is written or read. This pins them value for value.
describe('Prisma enums mirror the shared enums', () => {
  it.each([
    'Role',
    'SubscriptionStatus',
    'BillingInterval',
    'ProjectStatus',
    'MovementType',
    'MovementDirection',
    'ReturnReason',
    'TransferStatus',
    'EditRequestKind',
    'EditRequestStatus',
    'ProjectListKind',
    'AssetCondition',
    'ImportKind',
    'ImportStatus',
    'InvoiceKind',
    'InvoiceStatus',
    'PaymentMethod',
  ] as const)('%s', (name) => {
    const db = (Db as unknown as Record<string, Record<string, string> | undefined>)[name];
    const shared = (Shared as unknown as Record<string, Record<string, string> | undefined>)[name];
    expect(db).toBeDefined();
    expect(shared).toBeDefined();
    expect(Object.values(db ?? {}).sort()).toEqual(Object.values(shared ?? {}).sort());
  });
});
