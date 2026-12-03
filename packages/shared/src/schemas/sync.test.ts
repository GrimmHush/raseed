import { describe, expect, it } from 'vitest';
import { SYNC_BATCH_MAX, syncBatchSchema, syncCommandTypeSchema, syncTransferReceivePayloadSchema } from '../index';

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
    expect(syncCommandTypeSchema.safeParse('TRANSFER_RECEIVE').success).toBe(true);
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
  it('reports both halves at once', () => {
    const r = syncTransferReceivePayloadSchema.safeParse({ transferId: 'x', occurredAt: '2026-01-01T00:00:00Z', lines: [] });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.path.join('.')).sort()).toEqual(['lines', 'transferId']);
  });
});
