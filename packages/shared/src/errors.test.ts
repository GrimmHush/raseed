import { describe, expect, it } from 'vitest';
import { apiErrorSchema, ERROR_CODES, ERROR_HTTP_STATUS } from './errors';

// M15 (C8, C9, C10, D-127).
describe('apiErrorSchema', () => {
  const requestId = '3f2a9c1e-7b4d-4e8a-9f10-2b3c4d5e6f70';

  it('accepts a code with or without details, with its request id', () => {
    expect(apiErrorSchema.safeParse({ code: 'SEAT_LIMIT', details: { limit: 3 }, requestId }).success).toBe(true);
    expect(apiErrorSchema.safeParse({ code: 'NOT_FOUND', requestId }).success).toBe(true);
  });

  it('refuses an extra key, an unknown code, a missing or empty request id, and a message', () => {
    expect(apiErrorSchema.safeParse({ code: 'NOT_FOUND', requestId, stray: 1 }).success).toBe(false);
    expect(apiErrorSchema.safeParse({ code: 'NOT_A_CODE', requestId }).success).toBe(false);
    expect(apiErrorSchema.safeParse({ code: 'NOT_FOUND' }).success).toBe(false);
    expect(apiErrorSchema.safeParse({ code: 'NOT_FOUND', requestId: '' }).success).toBe(false);
    expect(apiErrorSchema.safeParse({ code: 'NOT_FOUND', requestId, message: 'Not Found' }).success).toBe(false);
  });
});

describe('ERROR_HTTP_STATUS', () => {
  it('has a line for every code and nothing else', () => {
    expect(Object.keys(ERROR_HTTP_STATUS)).toEqual(Object.keys(ERROR_CODES));
  });
});
