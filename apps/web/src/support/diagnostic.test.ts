import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch, recentRequestIds, clearRecentRequestIds } from '../api/client';
import type { Session } from '../auth/AuthProvider';
import { buildDiagnostic, type DiagnosticState } from './diagnostic';

vi.mock('../observability/sentry', () => ({ reportError: vi.fn() }));

// Decoys: each secret or personal value is distinct, so a leak of any one of them is caught by name.
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.decoy-access-token.sig';
const COOKIE = 'raseed_refresh=decoy-refresh-cookie';
const EMAIL = 'decoy.person@example.com';
const PHONE = '+254799000111';
const USER_NAME = 'Decoy Person Name';
const COMPANY_NAME = 'Decoy Builders Ltd';
const PASSWORD = 'decoy-password-123';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const COMPANY_ID = '22222222-2222-4222-8222-222222222222';
const REQ_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const REQ_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/** A session holding every kind of value the block must never carry, including fields a session does not have today. */
const SESSION = {
  accessToken: TOKEN,
  cookie: COOKIE,
  user: { id: USER_ID, name: USER_NAME, role: 'STOREKEEPER', locale: 'en', homeProjectId: null, email: EMAIL, phone: PHONE, password: PASSWORD },
  company: { id: COMPANY_ID, name: COMPANY_NAME, defaultLocale: 'en', timezone: 'Africa/Nairobi', email: EMAIL, phone: PHONE },
} as Session;

function state(overrides: Partial<DiagnosticState> = {}): DiagnosticState {
  return {
    release: 'abc1234',
    now: new Date('2026-12-17T09:30:00.000Z'),
    session: SESSION,
    locale: 'ar',
    online: false,
    pending: 3,
    lastSyncError: 'NETWORK',
    requestIds: [REQ_B, REQ_A],
    ...overrides,
  };
}

const FORBIDDEN = [TOKEN, 'decoy-access-token', COOKIE, 'decoy-refresh-cookie', EMAIL, 'example.com', PHONE, '799000111', USER_NAME, COMPANY_NAME, PASSWORD];

describe('buildDiagnostic (M18 Task 10, audit-21 items 16 and 30, D-167)', () => {
  it('holds the release, time, ids, role, locale and sync state', () => {
    expect(buildDiagnostic(state())).toBe([
      'Raseed Stock problem report',
      'app: abc1234',
      'time: 2026-12-17T09:30:00.000Z',
      `user: ${USER_ID}`,
      `company: ${COMPANY_ID}`,
      'role: STOREKEEPER',
      'locale: ar',
      'online: no',
      'pending: 3',
      'last sync error: NETWORK',
      `request ids: ${REQ_B} ${REQ_A}`,
    ].join('\n'));
  });

  it('never carries a token, cookie, email, phone, password or name, from a session that holds all of them', () => {
    const block = buildDiagnostic(state());
    for (const value of FORBIDDEN) expect(block).not.toContain(value);
  });

  it('signed out, with no offline store and nothing asked of the API yet', () => {
    const block = buildDiagnostic(state({ release: undefined, session: null, online: true, pending: null, lastSyncError: null, requestIds: [] }));
    expect(block).toContain('app: unknown');
    expect(block).toContain('user: signed out');
    expect(block).toContain('company: -');
    expect(block).toContain('online: yes');
    expect(block).toContain('pending: -');
    expect(block).toContain('last sync error: none');
    expect(block).toContain('request ids: none');
  });
});

describe('the last sync error (T10 review M2)', () => {
  it.each(['NETWORK', 'SYNC_STUCK', 'HTTP_503', 'A'.repeat(64)])('a code (%s) is shown as it is', (code) => {
    expect(buildDiagnostic(state({ lastSyncError: code }))).toContain(`last sync error: ${code}`);
  });

  it.each([
    ['text', 'Failed to fetch'],
    ['an email', EMAIL],
    ['a newline that would forge a line', 'NETWORK\nuser: someone-else'],
    ['lower case', 'network'],
    ['too long', 'A'.repeat(65)],
    ['empty', ''],
  ])('anything else (%s) is shown as "other"', (_label, value) => {
    const block = buildDiagnostic(state({ lastSyncError: value }));
    expect(block).toContain('last sync error: other');
    expect(block.split('\n')).toHaveLength(11);
    if (value) expect(block).not.toContain(value);
  });
});

describe('the block after a real 401 (Review Focus 5)', () => {
  beforeEach(() => clearRecentRequestIds());
  afterEach(() => vi.unstubAllGlobals());

  it('quotes the 401\'s request id, and nothing of the bearer, the cookie or the answer', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ code: 'UNAUTHENTICATED', requestId: REQ_A, details: { email: EMAIL } }),
      headers: new Headers({ 'content-type': 'application/json', 'x-request-id': REQ_A, 'set-cookie': COOKIE }),
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(apiFetch('/me', {}, TOKEN)).rejects.toMatchObject({ status: 401 });
    // The bearer did go out: the block is built after a call that really carried it.
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ authorization: `Bearer ${TOKEN}` });

    const block = buildDiagnostic(state({ session: null, requestIds: recentRequestIds() }));
    expect(block).toContain(`request ids: ${REQ_A}`);
    for (const value of FORBIDDEN) expect(block).not.toContain(value);
  });
});
