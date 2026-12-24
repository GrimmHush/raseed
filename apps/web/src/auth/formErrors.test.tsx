import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { assignAssetSchema, createAssetSchema, createPlanLineSchema, createProjectSchema, loginSchema, signupSchema } from '@raseed/shared';
import { ApiError, NETWORK_ERROR } from '../api/client';
import { initI18n, setLocale } from '../i18n';
import { itemFieldErrors, useErrorText } from './formErrors';

// M15 (C9, D-127): an INTERNAL failure says its request id's first 8 characters, so the user can quote it.
describe('useErrorText().forError', () => {
  const RID = '3f2a9c1e-7b4d-4e8a-9f10-2b3c4d5e6f70';
  const forError = () => renderHook(() => useErrorText()).result.current.forError;

  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });

  it('INTERNAL shows the reference', () => {
    expect(forError()(new ApiError('INTERNAL', 500, undefined, RID))).toBe('Something went wrong. Please try again. Reference: 3f2a9c1e');
  });

  it('INTERNAL shows the reference in Arabic, the id isolated from the Arabic around it', async () => {
    await setLocale('ar');
    expect(forError()(new ApiError('INTERNAL', 500, undefined, RID))).toBe('حدث خطأ ما. يرجى المحاولة مرة أخرى. المرجع: \u20683f2a9c1e\u2069');
  });

  it('an unknown code shown as INTERNAL\'s text carries it too; only the first 8 characters, never the whole id', () => {
    const text = forError()(new ApiError('SOME_FUTURE_CODE', 409, undefined, RID));
    expect(text).toContain('Reference: 3f2a9c1e');
    expect(text).not.toContain(RID.slice(8));
  });

  it('decides INTERNAL on the code, not the text: a code whose own text equals INTERNAL\'s gets no reference', async () => {
    const i18n = await initI18n();
    i18n.addResource('en', 'errors', 'TWIN_OF_INTERNAL', i18n.t('errors:INTERNAL'));
    expect(forError()(new ApiError('TWIN_OF_INTERNAL', 409, undefined, RID))).toBe('Something went wrong. Please try again.');
  });

  it('no reference for a code with its own text, for an error without an id, or for a client-side error', () => {
    expect(forError()(new ApiError('SEAT_LIMIT', 409, undefined, RID))).not.toContain('Reference');
    expect(forError()(new ApiError('INTERNAL', 500))).toBe('Something went wrong. Please try again.');
    expect(forError()(new ApiError(NETWORK_ERROR, 0))).not.toContain('Reference');
    expect(forError()(new Error('boom'))).toBe('Something went wrong. Please try again.');
  });
});

// M23 Task 12: a field's specific text comes from `forIssue`; anything it does not cover is the generic text.
describe('itemFieldErrors forIssue', () => {
  const text = { names: 'NAMES', generic: 'GENERIC' };

  it('uses the specific text for a field and code, and generic when it returns undefined', () => {
    const forIssue = (field: string, code: string) => (field === 'unit' && code === 'too_small' ? 'UNIT' : undefined);
    expect(itemFieldErrors([{ path: 'unit', code: 'too_small' }, { path: 'code', code: 'too_big' }], { ...text, forIssue })).toEqual({
      unit: 'UNIT',
      code: 'GENERIC',
    });
  });

  it('without forIssue every field is generic (the category panel)', () => {
    expect(itemFieldErrors([{ path: 'nameEn', code: 'too_big' }], text)).toEqual({ nameEn: 'GENERIC' });
  });

  it('keeps the first issue per field, and never asks forIssue about the names pair', () => {
    const asked: string[] = [];
    const forIssue = (field: string, code: string) => { asked.push(`${field}:${code}`); return `S-${code}`; };
    const out = itemFieldErrors(
      [{ path: 'nameEn', code: 'custom' }, { path: 'unit', code: 'too_small' }, { path: 'unit', code: 'too_big' }, { path: 'bogus', code: 'x' }],
      { ...text, forIssue },
    );
    expect(out).toEqual({ names: 'NAMES', unit: 'S-too_small' });
    expect(asked).toEqual(['unit:too_small']);
  });
});

// M32 (D-214): what a field says comes from the shared schemas' own issues, so a reworded refusal there fails here.
describe('useErrorText().forIssues says what to do', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });
  type Schema = { safeParse: (v: unknown) => { success: boolean; error?: { issues: never[] } } };
  const say = (schema: unknown, value: unknown, field: string) => {
    const { forIssues } = renderHook(() => useErrorText()).result.current;
    const parsed = (schema as Schema).safeParse(value);
    return parsed.success ? undefined : forIssues(parsed.error!.issues)[field];
  };
  const ID = '11111111-1111-4111-8111-111111111111';
  const plan = (plannedQty: string) => ({ projectId: ID, itemId: ID, plannedQty });
  const asset = (over: object) => ({ name: 'Mixer', unitPrice: '10', totalQty: 1, serialNumbers: [], ...over });
  const FUTURE = new Date(Date.now() + 3 * 86_400_000).toISOString();

  it.each([
    [loginSchema, { identifier: '', password: '' }, 'identifier', 'Enter your email or phone number.'],
    [loginSchema, { identifier: '', password: '' }, 'password', 'Enter your password.'],
    [signupSchema, { password: 'short' }, 'password', 'Use at least 12 characters.'],
    [signupSchema, { email: 'abc' }, 'email', 'Enter a full email address, like name@example.com.'],
    [createProjectSchema, { name: 'K' }, 'name', 'Enter a name of 2 letters or more.'],
    [createPlanLineSchema, plan('0'), 'plannedQty', 'Enter a number above zero.'],
    [createPlanLineSchema, plan('1,000'), 'plannedQty', 'Enter a number with up to 3 decimals, like 25.5.'],
    [createPlanLineSchema, plan('1.0005'), 'plannedQty', 'Enter a number with up to 3 decimals, like 25.5.'],
    [assignAssetSchema, { qty: 1, projectId: ID, issuedAt: FUTURE }, 'issuedAt', 'This date is in the future. Choose today or an earlier day.'],
    [createAssetSchema, asset({ totalQty: Number.NaN }), 'totalQty', 'Enter a whole number, like 25.'],
    [createAssetSchema, asset({ serialNumbers: Array.from({ length: 201 }, (_, i) => `S${i}`) }), 'serialNumbers', 'List 200 or fewer.'],
  ])('case %#', (schema, value, field, text) => {
    expect(say(schema, value, field)).toBe(text);
  });
});
