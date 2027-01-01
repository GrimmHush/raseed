import { describe, expect, it } from 'vitest';
import { SYNC_BATCH_MAX, syncBatchSchema, syncCommandTypeSchema, syncResponseSchema, syncTransferReceivePayloadSchema } from '../index';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const cmd = (n: number, over: Record<string, unknown> = {}) => ({
  id: id(n),
  type: 'RECEIPT',
  payload: {},
  createdAt: '2026-12-04T08:00:00+03:00',
  deviceId: 'device-1',
  ...over,
});

describe('syncBatchSchema', () => {
  it('accepts up to SYNC_BATCH_MAX commands and refuses more', () => {
    const many = (n: number) => ({ commands: Array.from({ length: n }, (_, i) => cmd(i + 1)) });
    expect(syncBatchSchema.safeParse(many(SYNC_BATCH_MAX)).success).toBe(true);
    expect(syncBatchSchema.safeParse(many(SYNC_BATCH_MAX + 1)).success).toBe(false);
  });
  it('keeps an unknown type in the envelope, so the server refuses that command alone', () => {
    expect(syncBatchSchema.safeParse({ commands: [cmd(1, { type: 'TELEPORT' })] }).success).toBe(true);
    expect(syncCommandTypeSchema.safeParse('TELEPORT').success).toBe(false);
    for (const type of ['TRANSFER_RECEIVE', 'RECEIPT_LINES', 'ISSUE_LINES']) expect(syncCommandTypeSchema.safeParse(type).success).toBe(true);
  });
  it('refuses a command id that is not a uuid', () => {
    expect(syncBatchSchema.safeParse({ commands: [cmd(1, { id: 'x' })] }).success).toBe(false);
  });
});

describe('syncTransferReceivePayloadSchema', () => {
  it('is the online receive body plus transferId', () => {
    const r = syncTransferReceivePayloadSchema.safeParse({
      transferId: id(9),
      occurredAt: '2026-01-01T00:00:00Z',
      lines: [{ lineId: id(5), receivedQty: '3' }],
    });
    expect(r.success).toBe(true);
    expect(r.success && r.data.occurredAt).toBeInstanceOf(Date);
  });
  it('reads its ids in lower case, while a command keeps its own id as sent, for the answer', () => {
    const a = 'aaaaaaaa-0000-4000-8000-00000000000a';
    const body = { transferId: a.toUpperCase(), occurredAt: '2026-01-01T00:00:00Z', lines: [{ lineId: a.toUpperCase(), receivedQty: '3' }] };
    expect(syncTransferReceivePayloadSchema.parse(body)).toMatchObject({ transferId: a, lines: [{ lineId: a }] });
    expect(syncBatchSchema.parse({ commands: [cmd(1, { id: a.toUpperCase() })] }).commands[0]!.id).toBe(a.toUpperCase());
  });
  it('reports both halves at once', () => {
    const r = syncTransferReceivePayloadSchema.safeParse({ transferId: 'x', occurredAt: '2026-01-01T00:00:00Z', lines: [] });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.path.join('.')).sort()).toEqual(['lines', 'transferId']);
  });
});

describe('syncResponseSchema (final wave M-3)', () => {
  it('accepts a result status this build does not know, keeping the ones it does', () => {
    const parsed = syncResponseSchema.safeParse({
      results: [{ id: 'a', status: 'DEFERRED' }, { id: 'b', status: 'APPLIED', resultId: 'm1' }],
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.results.map((r) => r.status)).toEqual(['DEFERRED', 'APPLIED']);
  });
  it('leaves out a result with no status or no id, and keeps the ones beside it (D-245)', () => {
    const parsed = syncResponseSchema.safeParse({
      results: [{ id: 'a' }, { id: 'b', status: 'APPLIED' }, { status: 'APPLIED' }, null, 'text', { id: 'c', status: 'REJECTED', code: 'X' }],
    });
    expect(parsed.data?.results.map((r) => r.id)).toEqual(['b', 'c']);
  });
  it('keeps a refusal whose explanation it cannot read, without the explanation (D-245)', () => {
    const parsed = syncResponseSchema.safeParse({
      results: [
        { id: 'a', status: 'REJECTED', code: 'CUSTOM_FIELD_INVALID', fields: [{ key: 'gate', reason: 'REQUIRED' }] },
        { id: 'b', status: 'REJECTED', code: 'X', details: 'text' },
      ],
    });
    expect(parsed.data?.results).toEqual([
      { id: 'a', status: 'REJECTED', code: 'CUSTOM_FIELD_INVALID' },
      { id: 'b', status: 'REJECTED', code: 'X' },
    ]);
  });
  it('still refuses an answer that is not a list of results', () => {
    expect(syncResponseSchema.safeParse({}).success).toBe(false);
    expect(syncResponseSchema.safeParse({ results: 'text' }).success).toBe(false);
  });
});
