import { describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import {
  ERROR_CODES,
  auditListQuerySchema,
  clientCommandId,
  correctMovementSchema,
  createAdjustmentSchema,
  createCategorySchema,
  createEditRequestSchema,
  createFieldDefinitionSchema,
  createIssueSchema,
  createItemSchema,
  createOpeningBalanceSchema,
  createReceiptSchema,
  createReturnFromSiteSchema,
  createReturnToSupplierSchema,
  createUserSchema,
  mfaVerifySchema,
  dashboardQuerySchema,
  editRequestListQuerySchema,
  emailField,
  forgotPasswordSchema,
  itemCardQuerySchema,
  itemQuerySchema,
  pageQuerySchema,
  platformAuditQuerySchema,
  platformMetricsQuerySchema,
  platformMfaVerifySchema,
  signupSchema,
  stockBalanceQuerySchema,
  syncBatchSchema,
  syncTransferReceivePayloadSchema,
  transferListQuerySchema,
} from '../index';

/**
 * M25 Task 5: what validation accepts, refuses and reports, pinned on zod 3 before the move to zod 4, and passing
 * unchanged after it. Only an issue's dot-joined `path` and `code` leave the process (AllExceptionsFilter,
 * `rejectionOf`), so those are what is pinned; zod's default message text is not, except where a message is an
 * ERROR_CODES value the web translates (`formErrors.ts` `forIssues`).
 *
 * zod 4 renamed some issue codes; the brief records that the wire carries the new names. Expected codes below are
 * written with zod 4's names, and zod 3's names are mapped onto them here, so the same pins hold on both.
 */
const RENAMED: Record<string, string> = {
  invalid_string: 'invalid_format',
  invalid_enum_value: 'invalid_value',
  invalid_literal: 'invalid_value',
  invalid_union_discriminator: 'invalid_union',
};

type Field = { path: string; code: string };

function fieldsOf(schema: ZodType<unknown>, input: unknown): Field[] {
  const r = schema.safeParse(input);
  if (r.success) throw new Error(`expected a refusal, got ${JSON.stringify(r.data)}`);
  return r.error.issues.map((i) => ({ path: i.path.join('.'), code: RENAMED[i.code] ?? i.code }));
}

function dataOf(schema: ZodType<unknown>, input: unknown): unknown {
  const r = schema.safeParse(input);
  if (!r.success) throw new Error(`expected success, got ${JSON.stringify(r.error.issues)}`);
  return r.data;
}

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const AT = '2026-01-01T08:00:00.000Z';

describe('emailField (signup, users, forgot password)', () => {
  const domain = `${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(60)}.com`; // 185 characters
  const local254 = 'a'.repeat(254 - 1 - domain.length);
  const cases: [string, string | false][] = [
    ['user@example.com', 'user@example.com'],
    ['user+tag@example.com', 'user+tag@example.com'],
    ['user@mail.example.co.ke', 'user@mail.example.co.ke'],
    ['USER@EXAMPLE.COM', 'user@example.com'],
    ['  user@example.com', 'user@example.com'],
    ['user@example.com  ', 'user@example.com'],
    ["o'brien@example.com", "o'brien@example.com"],
    ['u-ser_x@ex-ample.com', 'u-ser_x@ex-ample.com'],
    ['a@b.co', 'a@b.co'],
    ['user@xn--exmple-cua.com', 'user@xn--exmple-cua.com'],
    ['"john doe"@example.com', false],
    ['user@[192.168.0.1]', false],
    ['user@123.123.123.123', false],
    ['user@localhost', false],
    ['user@example.com.', false],
    ['user..name@example.com', false],
    ['.user@example.com', false],
    ['user.@example.com', false],
    ['jösé@example.com', false],
    ['user@exämple.com', false],
    ['user@example.c', false],
    ['user name@example.com', false],
    ['a#b@example.com', false],
    [`${local254}@${domain}`, `${local254}@${domain}`],
    [`${local254}a@${domain}`, false],
  ];

  it.each(cases)('%j', (input, expected) => {
    const r = emailField.safeParse(input);
    expect(r.success ? r.data : false).toBe(expected);
  });

  it('the long cases are 254 and 255 characters', () => {
    expect(`${local254}@${domain}`).toHaveLength(254);
    expect(`${local254}a@${domain}`).toHaveLength(255);
  });
});

describe('a .uuid() field', () => {
  const field = stockBalanceQuerySchema.shape.itemId;
  // The hand-written ids in seeds, scripts and migrations (the brief's grep) are v4-shaped, plus the nil uuid
  // (valuation.service.ts `COALESCE(cp.id, '00000000-0000-0000-0000-000000000000'::uuid)`).
  it.each([
    ['a v4 id', '3f2504e0-4f89-41d3-9a0c-0305e82c3301', true],
    ['an upper-case v4 id', '3F2504E0-4F89-41D3-9A0C-0305E82C3301', true],
    ['the seeds and fixtures form', '00000000-0000-4000-8000-0000000000aa', true],
    ['the nil uuid', '00000000-0000-0000-0000-000000000000', true],
    ['the max uuid', 'ffffffff-ffff-ffff-ffff-ffffffffffff', true],
    ['not a uuid', 'x', false],
    ['no dashes', '3f2504e04f8941d39a0c0305e82c3301', false],
  ])('%s', (_label, input, ok) => {
    expect(field.safeParse(input).success).toBe(ok);
  });

  it('a refusal is invalid_format', () => {
    expect(fieldsOf(stockBalanceQuerySchema, { itemId: 'x' })).toEqual([{ path: 'itemId', code: 'invalid_format' }]);
  });
});

describe('the sync envelope', () => {
  const cmd = (over: Record<string, unknown> = {}) => ({
    id: id(1),
    type: 'RECEIPT',
    payload: {},
    createdAt: '2026-12-04T08:00:00+03:00',
    deviceId: 'device-1',
    ...over,
  });

  it('a command without a payload is accepted, so the server refuses that command alone', () => {
    const { payload: _payload, ...noPayload } = cmd();
    expect(dataOf(syncBatchSchema, { commands: [noPayload] })).toStrictEqual({ commands: [noPayload] });
  });

  it.each([
    '2026-12-04T08:00:00+03:00',
    '2026-12-04T08:00:00+0300',
    '2026-12-04T08:00:00Z',
    '2026-12-04T08:00:00.123Z',
    '2026-12-04T08:00Z',
    '2026-12-04T08:00+03:00',
  ])('createdAt %s is accepted', (createdAt) => {
    expect(syncBatchSchema.safeParse({ commands: [cmd({ createdAt })] }).success).toBe(true);
  });

  it.each(['2026-12-04T08:00:00+03', '2026-12-04 08:00:00Z', '2026-12-04T24:00:00Z', '2026-12-04T08:00:00'])(
    'createdAt %s is refused',
    (createdAt) => {
      expect(fieldsOf(syncBatchSchema, { commands: [cmd({ createdAt })] })).toEqual([{ path: 'commands.0.createdAt', code: 'invalid_format' }]);
    },
  );

  it('reports a missing key, a wrong type, a bad id and an over-long device id', () => {
    const { deviceId: _d, ...noDevice } = cmd();
    expect(fieldsOf(syncBatchSchema, { commands: [noDevice, cmd({ type: 5 }), cmd({ id: 'x' }), cmd({ deviceId: 'd'.repeat(201) })] })).toEqual([
      { path: 'commands.0.deviceId', code: 'invalid_type' },
      { path: 'commands.1.type', code: 'invalid_type' },
      { path: 'commands.2.id', code: 'invalid_format' },
      { path: 'commands.3.deviceId', code: 'too_big' },
    ]);
  });

  it('an empty batch and a missing batch', () => {
    expect(fieldsOf(syncBatchSchema, { commands: [] })).toEqual([{ path: 'commands', code: 'too_small' }]);
    expect(fieldsOf(syncBatchSchema, {})).toEqual([{ path: 'commands', code: 'invalid_type' }]);
  });
});

describe('each sync command payload', () => {
  const base = { projectId: id(1), itemId: id(2), qty: '5', occurredAt: AT };
  const commands: [string, ZodType<unknown>, Record<string, unknown>][] = [
    ['RECEIPT', createReceiptSchema, { ...base, unitPrice: '10', supplier: 'S', docNo: 'D-1', expiryDate: '2027-01-01', customFields: { colour: 'red' } }],
    ['ISSUE', createIssueSchema, { ...base, block: 'B', floor: '1', apartment: '2', element: 'E', supervisor: 'S' }],
    ['RETURN_FROM_SITE', createReturnFromSiteSchema, { ...base, returnReason: 'OTHER', returnNote: 'left over', sourceMovementId: id(3) }],
    ['RETURN_TO_SUPPLIER', createReturnToSupplierSchema, { ...base, returnReason: 'OTHER', returnNote: 'damaged', supplier: 'S', docNo: 'D-2' }],
    ['ADJUSTMENT', createAdjustmentSchema, { ...base, direction: 'IN', reason: 'stock count', unitCost: '3' }],
    ['OPENING_BALANCE', createOpeningBalanceSchema, { ...base, unitCost: '3' }],
  ];

  it.each(commands)('%s: a valid payload parses, occurredAt becomes a Date', (_type, schema, payload) => {
    expect(dataOf(schema, payload)).toStrictEqual({ ...payload, occurredAt: new Date(AT) });
  });

  it.each(commands)('%s: an unknown key is dropped, not refused', (_type, schema, payload) => {
    expect(dataOf(schema, { ...payload, extra: 1 })).toStrictEqual({ ...payload, occurredAt: new Date(AT) });
  });

  it.each(commands)('%s: a missing required key is invalid_type', (_type, schema, payload) => {
    const { projectId: _p, ...rest } = payload;
    expect(fieldsOf(schema, rest)).toEqual([{ path: 'projectId', code: 'invalid_type' }]);
  });

  it.each(commands)('%s: a wrong type is invalid_type', (_type, schema, payload) => {
    expect(fieldsOf(schema, { ...payload, qty: 5 })).toEqual([{ path: 'qty', code: 'invalid_type' }]);
  });

  it.each(commands)('%s: a failed refinement on a field is custom (zero quantity, future date)', (_type, schema, payload) => {
    expect(fieldsOf(schema, { ...payload, qty: '0' })).toEqual([{ path: 'qty', code: 'custom' }]);
    expect(fieldsOf(schema, { ...payload, occurredAt: '2999-01-01T00:00:00Z' })).toEqual([{ path: 'occurredAt', code: 'custom' }]);
    expect(fieldsOf(schema, { ...payload, qty: 'abc' })).toEqual([
      { path: 'qty', code: 'custom' },
      { path: 'qty', code: 'custom' },
      { path: 'qty', code: 'custom' },
    ]);
  });

  it.each(commands)('%s: an over-long clientCommandId', (_type, schema, payload) => {
    expect(fieldsOf(schema, { ...payload, clientCommandId: `${id(4)}x` })).toEqual([
      { path: 'clientCommandId', code: 'invalid_format' },
      { path: 'clientCommandId', code: 'too_big' },
    ]);
  });

  it.each([
    ['RECEIPT', createReceiptSchema, 'supplier', 201],
    ['ISSUE', createIssueSchema, 'block', 101],
    ['RETURN_FROM_SITE', createReturnFromSiteSchema, 'returnNote', 501],
    ['RETURN_TO_SUPPLIER', createReturnToSupplierSchema, 'docNo', 101],
    ['ADJUSTMENT', createAdjustmentSchema, 'reason', 1001],
  ] as const)('%s: a too-long %s is too_big', (type, schema, key, length) => {
    const payload = commands.find(([t]) => t === type)![2];
    expect(fieldsOf(schema, { ...payload, [key]: 'x'.repeat(length) })).toEqual([{ path: key, code: 'too_big' }]);
  });

  it('the object refinements: OTHER without a note, a unit cost on OUT', () => {
    const ret = { ...base, returnReason: 'OTHER' };
    expect(fieldsOf(createReturnFromSiteSchema, ret)).toEqual([{ path: 'returnNote', code: 'custom' }]);
    expect(fieldsOf(createReturnToSupplierSchema, ret)).toEqual([{ path: 'returnNote', code: 'custom' }]);
    expect(fieldsOf(createAdjustmentSchema, { ...base, direction: 'OUT', reason: 'stock count', unitCost: '1' })).toEqual([
      { path: 'unitCost', code: 'custom' },
    ]);
  });

  it('an object refinement still runs beside a field that is only too long, and not beside a missing key', () => {
    const ret = { ...base, returnReason: 'OTHER', supplier: 'x'.repeat(201) };
    expect(fieldsOf(createReturnToSupplierSchema, ret)).toEqual([
      { path: 'supplier', code: 'too_big' },
      { path: 'returnNote', code: 'custom' },
    ]);
    const { itemId: _i, ...noItem } = ret;
    expect(fieldsOf(createReturnToSupplierSchema, noItem)).toEqual([
      { path: 'itemId', code: 'invalid_type' },
      { path: 'supplier', code: 'too_big' },
    ]);
  });

  it('a bad enum value and a bad calendar day', () => {
    expect(fieldsOf(createReturnFromSiteSchema, { ...base, returnReason: 'NOPE' })).toEqual([{ path: 'returnReason', code: 'invalid_value' }]);
    expect(fieldsOf(createReceiptSchema, { ...base, expiryDate: '2026-02-30' })).toEqual([{ path: 'expiryDate', code: 'custom' }]);
    // The day regex fails and both refinements still run after it ('soon' sorts after '9998-12-31').
    expect(fieldsOf(createReceiptSchema, { ...base, expiryDate: 'soon' })).toEqual([
      { path: 'expiryDate', code: 'invalid_format' },
      { path: 'expiryDate', code: 'custom' },
      { path: 'expiryDate', code: 'custom' },
    ]);
  });

  it('customFields: a key over 100 characters is too_big on that key, more than 50 keys is custom', () => {
    const longKey = 'k'.repeat(101);
    expect(fieldsOf(createReceiptSchema, { ...base, customFields: { [longKey]: 'v' } })).toEqual([{ path: `customFields.${longKey}`, code: 'too_big' }]);
    expect(fieldsOf(createReceiptSchema, { ...base, customFields: { k: 'v'.repeat(1001) } })).toEqual([{ path: 'customFields.k', code: 'too_big' }]);
    expect(fieldsOf(createReceiptSchema, { ...base, customFields: { k: 1 } })).toEqual([{ path: 'customFields.k', code: 'invalid_union' }]);
    const many = Object.fromEntries(Array.from({ length: 51 }, (_, n) => [`k${n}`, null]));
    expect(fieldsOf(createReceiptSchema, { ...base, customFields: many })).toEqual([{ path: 'customFields', code: 'custom' }]);
  });

  it.each([
    ['2026-12-04T08:00:00+03:00', '2026-12-04T05:00:00.000Z'],
    ['2026-12-04T08:00:00+0300', '2026-12-04T05:00:00.000Z'],
    ['2026-12-04T08:00Z', '2026-12-04T08:00:00.000Z'],
    ['2026-12-04T08:00:00.5Z', '2026-12-04T08:00:00.500Z'],
  ])('occurredAt %s is accepted as %s', (occurredAt, iso) => {
    const parsed = dataOf(createReceiptSchema, { ...base, occurredAt }) as { occurredAt: Date };
    expect(parsed.occurredAt.toISOString()).toBe(iso);
  });

  it.each(['2026-12-04', '2026-12-04T08:00:00', '2026-12-04T08:00:00+03', 'yesterday'])('occurredAt %s is refused', (occurredAt) => {
    expect(fieldsOf(createReceiptSchema, { ...base, occurredAt })).toEqual([{ path: 'occurredAt', code: 'invalid_format' }]);
  });
});

describe('TRANSFER_RECEIVE (an intersection)', () => {
  const valid = { transferId: id(9), occurredAt: AT, lines: [{ lineId: id(5), receivedQty: '3' }] };

  it('a valid payload', () => {
    expect(dataOf(syncTransferReceivePayloadSchema, valid)).toStrictEqual({ ...valid, occurredAt: new Date(AT) });
  });

  it('an unknown key is dropped', () => {
    expect(dataOf(syncTransferReceivePayloadSchema, { ...valid, extra: 1 })).toStrictEqual({ ...valid, occurredAt: new Date(AT) });
  });

  it('both halves report at once', () => {
    expect(fieldsOf(syncTransferReceivePayloadSchema, {})).toEqual([
      { path: 'transferId', code: 'invalid_type' },
      { path: 'occurredAt', code: 'invalid_type' },
      { path: 'lines', code: 'invalid_type' },
    ]);
  });

  it('a wrong type, a bad line id, a repeated line, too many lines', () => {
    expect(fieldsOf(syncTransferReceivePayloadSchema, { ...valid, transferId: 5 })).toEqual([{ path: 'transferId', code: 'invalid_type' }]);
    expect(fieldsOf(syncTransferReceivePayloadSchema, { ...valid, lines: [{ lineId: 'x', receivedQty: '3' }] })).toEqual([
      { path: 'lines.0.lineId', code: 'invalid_format' },
    ]);
    expect(fieldsOf(syncTransferReceivePayloadSchema, { ...valid, lines: [valid.lines[0], valid.lines[0]] })).toEqual([{ path: 'lines', code: 'custom' }]);
    const many = Array.from({ length: 101 }, (_, n) => ({ lineId: id(100 + n), receivedQty: '1' }));
    expect(fieldsOf(syncTransferReceivePayloadSchema, { ...valid, lines: many })).toEqual([{ path: 'lines', code: 'too_big' }]);
  });
});

describe('the other places an unknown value is taken', () => {
  it('a correction without a replacement passes the schema (the service validates the replacement)', () => {
    expect(dataOf(correctMovementSchema, { reason: 'wrong qty' })).toStrictEqual({ reason: 'wrong qty' });
  });

  it('a CORRECT edit request without a replacement is custom on replacement', () => {
    expect(fieldsOf(createEditRequestSchema, { kind: 'CORRECT', movementId: id(1), reason: 'wrong qty' })).toEqual([
      { path: 'replacement', code: 'custom' },
    ]);
  });

  it('an unknown edit request kind', () => {
    expect(fieldsOf(createEditRequestSchema, { kind: 'NOPE' })).toEqual([{ path: 'kind', code: 'invalid_union' }]);
  });
});

describe('strict objects and superRefine', () => {
  it('an unknown key on a strict object is one unrecognized_keys issue at the root', () => {
    expect(fieldsOf(forgotPasswordSchema, { email: 'a@b.co', extra: 1, more: 2 })).toEqual([{ path: '', code: 'unrecognized_keys' }]);
  });

  it('a failed superRefine is custom on the path it names', () => {
    expect(fieldsOf(dashboardQuerySchema, { from: '2026-01-01' })).toEqual([{ path: 'to', code: 'custom' }]);
    expect(fieldsOf(dashboardQuerySchema, { from: '2026-02-01', to: '2026-01-01' })).toEqual([{ path: 'from', code: 'custom' }]);
  });
});

describe('defaults: parse {} and the query strings', () => {
  it.each([
    ['auditListQuerySchema', auditListQuerySchema, { limit: 50 }],
    ['itemQuerySchema', itemQuerySchema, { limit: 50 }],
    ['itemCardQuerySchema', itemCardQuerySchema, { limit: 50, order: 'asc' }],
    ['editRequestListQuerySchema', editRequestListQuerySchema, { limit: 50 }],
    ['transferListQuerySchema', transferListQuerySchema, { limit: 50 }],
    ['platformAuditQuerySchema', platformAuditQuerySchema, { limit: 50 }],
    ['platformMetricsQuerySchema', platformMetricsQuerySchema, { weeks: 12 }],
    ['pageQuerySchema', pageQuerySchema, {}],
  ] as const)('%s', (_name, schema, expected) => {
    expect(dataOf(schema, {})).toStrictEqual(expected);
  });

  it('a query-string limit is coerced; blank, non-numeric and fractional are refused', () => {
    expect(dataOf(itemQuerySchema, { limit: '20' })).toStrictEqual({ limit: 20 });
    expect(dataOf(itemQuerySchema, { active: 'true' })).toStrictEqual({ active: true, limit: 50 });
    expect(fieldsOf(itemQuerySchema, { limit: '' })).toEqual([{ path: 'limit', code: 'too_small' }]);
    expect(fieldsOf(itemQuerySchema, { limit: 'abc' })).toEqual([{ path: 'limit', code: 'invalid_type' }]);
    expect(fieldsOf(itemQuerySchema, { limit: '2.5' })).toEqual([{ path: 'limit', code: 'invalid_type' }]);
    expect(fieldsOf(itemQuerySchema, { limit: '101' })).toEqual([{ path: 'limit', code: 'too_big' }]);
    expect(fieldsOf(itemQuerySchema, { active: 'yes' })).toEqual([{ path: 'active', code: 'invalid_value' }]);
    expect(dataOf(pageQuerySchema, { limit: '7' })).toStrictEqual({ limit: 7 });
  });

  it('signup defaults the locale; a blank optional name on a category is kept as an undefined key', () => {
    const signup = { companyName: 'Acme', name: 'Owner', email: 'o@acme.co', password: 'a-long-passphrase' };
    expect(dataOf(signupSchema, signup)).toStrictEqual({ ...signup, locale: 'ar' });
    expect(dataOf(createCategorySchema, { nameEn: '  ', nameAr: 'اسم' })).toStrictEqual({ nameEn: undefined, nameAr: 'اسم' });
  });
});

describe('messages that are error codes (the web translates issue.message)', () => {
  const signup = { companyName: 'Acme', name: 'Owner', password: 'a-long-passphrase' };
  const issuesOf = (schema: ZodType<unknown>, input: unknown) => {
    const r = schema.safeParse(input);
    if (r.success) throw new Error('expected a refusal');
    return r.error.issues.map((i) => ({ path: i.path.join('.'), code: RENAMED[i.code] ?? i.code, message: i.message }));
  };

  it('a missing or blank signup email is EMAIL_REQUIRED', () => {
    expect(issuesOf(signupSchema, signup)).toEqual([{ path: 'email', code: 'invalid_type', message: ERROR_CODES.EMAIL_REQUIRED }]);
    expect(issuesOf(signupSchema, { ...signup, email: '   ' })).toEqual([{ path: 'email', code: 'invalid_type', message: ERROR_CODES.EMAIL_REQUIRED }]);
  });

  it('a malformed, null or non-string signup email is not EMAIL_REQUIRED', () => {
    for (const email of ['not-an-email', null, 5]) {
      const issues = issuesOf(signupSchema, { ...signup, email });
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({ path: 'email', code: email === 'not-an-email' ? 'invalid_format' : 'invalid_type' });
      expect(issues[0]!.message).not.toBe(ERROR_CODES.EMAIL_REQUIRED);
    }
  });

  it('a category or item with no name is VALIDATION_FAILED on nameEn', () => {
    expect(issuesOf(createCategorySchema, {})).toEqual([{ path: 'nameEn', code: 'custom', message: ERROR_CODES.VALIDATION_FAILED }]);
    expect(issuesOf(createItemSchema, { code: 'c-1', categoryId: id(1), unit: 'bag' })).toEqual([
      { path: 'nameEn', code: 'custom', message: ERROR_CODES.VALIDATION_FAILED },
    ]);
  });

  it('a user with neither email nor phone is CONTACT_REQUIRED on email', () => {
    expect(issuesOf(createUserSchema, { name: 'Sam', role: 'STOREKEEPER', homeProjectId: id(1) })).toEqual([
      { path: 'email', code: 'custom', message: ERROR_CODES.CONTACT_REQUIRED },
    ]);
  });
});

// Found by the first CI run on zod 4 (ItemForm.test.tsx counted 4 problems, not 3). zod 3 made a failed check before a
// transform fatal, so the object's refines did not run; zod 4 runs them unless the check aborts.
describe("a failed check before a transform skips the object's refines", () => {
  it('the empty item form: code, category and unit, no name problem', () => {
    const empty = { code: '', nameEn: '', nameAr: '', categoryId: '', unit: '' };
    expect(fieldsOf(createItemSchema, empty)).toEqual([
      { path: 'code', code: 'too_small' },
      { path: 'categoryId', code: 'invalid_format' },
      { path: 'unit', code: 'too_small' },
    ]);
  });

  it('a field with no transform still lets the name refine run', () => {
    expect(fieldsOf(createItemSchema, { code: 'c-1', nameEn: '', categoryId: '', unit: 'bag' })).toEqual([
      { path: 'categoryId', code: 'invalid_format' },
      { path: 'nameEn', code: 'custom' },
    ]);
  });

  it('an over-long name or code is the only problem', () => {
    const long = 'x'.repeat(121);
    expect(fieldsOf(createCategorySchema, { nameEn: long, nameAr: '' })).toEqual([{ path: 'nameEn', code: 'too_big' }]);
    expect(fieldsOf(createItemSchema, { code: 'c-1', nameEn: long, categoryId: id(1), unit: 'bag' })).toEqual([
      { path: 'nameEn', code: 'too_big' },
    ]);
    expect(fieldsOf(createItemSchema, { code: 'c'.repeat(51), categoryId: id(1), unit: 'bag' })).toEqual([{ path: 'code', code: 'too_big' }]);
    // SELECT with no options: without the abort the superRefine would add options:custom.
    expect(fieldsOf(createFieldDefinitionSchema, { entity: 'ITEM', key: 'colour', labelEn: 'x'.repeat(101), type: 'SELECT' })).toEqual([
      { path: 'labelEn', code: 'too_big' },
    ]);
  });

  it('an over-long two-step code beside a recovery code is only too_big (tenant and platform)', () => {
    const body = { mfaToken: 't', code: '1'.repeat(17), recoveryCode: 'abcde-fghij' };
    expect(fieldsOf(mfaVerifySchema, body)).toEqual([{ path: 'code', code: 'too_big' }]);
    expect(fieldsOf(platformMfaVerifySchema, body)).toEqual([{ path: 'code', code: 'too_big' }]);
  });

  it('a malformed instant skips the refine beside it', () => {
    const base = { projectId: id(1), itemId: id(2), qty: '5', occurredAt: 'soon', returnReason: 'OTHER' };
    expect(fieldsOf(createReturnFromSiteSchema, base)).toEqual([{ path: 'occurredAt', code: 'invalid_format' }]);
    expect(fieldsOf(auditListQuerySchema, { from: 'soon', to: AT })).toEqual([{ path: 'from', code: 'invalid_format' }]);
  });
});

// Found by the final review: the web's fallback id (no crypto.randomUUID) set no version or variant bits, and zod 4's
// .uuid() checks them. Ids a device makes keep zod 3's shape; keys the server made stay strict.
describe('ids a device makes keep the zod 3 shape', () => {
  const nonRfc = '0b5f2b5e-9a7c-0f62-1f43-0d7e8d3c2a11'; // version 0, variant 0: what the old fallback could make

  it('a client command id and a sync command id accept any 8-4-4-4-12 hex', () => {
    expect(clientCommandId.safeParse(nonRfc).success).toBe(true);
    const command = { id: nonRfc, type: 'RECEIPT', payload: {}, createdAt: AT, deviceId: nonRfc };
    expect(syncBatchSchema.safeParse({ commands: [command] }).success).toBe(true);
    expect(fieldsOf(clientCommandId, 'not-a-uuid')).toEqual([{ path: '', code: 'invalid_format' }]);
  });

  it('a key the server made is still checked strictly', () => {
    expect(fieldsOf(stockBalanceQuerySchema, { itemId: nonRfc })).toEqual([{ path: 'itemId', code: 'invalid_format' }]);
  });
});
