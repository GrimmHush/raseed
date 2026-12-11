import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLATFORM_AUDIT_ACTIONS } from '@raseed/shared';
import { initI18n, setLocale } from '../i18n';
import enPlatform from '../locales/en/platform.json';
import arPlatform from '../locales/ar/platform.json';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { PlatformApp } from './PlatformApp';
import { localTime } from './PlatformAudit';
import { resetPlatformSession, setPlatformSession } from './platformClient';

const COMPANY = '11111111-1111-4111-8111-111111111111';
const GONE = '99999999-9999-4999-8999-999999999999';
const ADMIN = { id: '22222222-2222-4222-8222-222222222222', name: 'Op Admin' };

const entry = (over: Record<string, unknown>) => ({
  id: crypto.randomUUID(),
  at: '2026-12-11T09:30:00.000Z',
  action: 'COMPANY_VIEWED',
  admin: ADMIN,
  companyId: COMPANY,
  companyName: 'Acme Builders',
  details: null,
  ip: '203.0.113.7',
  requestId: null,
  ...over,
});

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/platform/*" element={<PlatformApp />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('platform audit view (M10 Task 5)', () => {
  beforeEach(async () => {
    resetPlatformSession();
    await initI18n();
    await setLocale('en');
    setPlatformSession('platform-token', { id: ADMIN.id, email: 'op@raseed.test', name: ADMIN.name });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('lists time, admin, action label, company and IP, newest first, and loads more with the cursor', async () => {
    const api = stubApi({
      '/platform/audit': reply(200, {
        items: [
          entry({ action: 'PLATFORM_SIGN_IN_FAILED', admin: null, companyId: null, companyName: null, ip: '198.51.100.2' }),
          entry({ action: 'PAYMENT_RECORDED' }),
        ],
        nextCursor: 'cursor-1',
      }),
      '/platform/audit?cursor=cursor-1': reply(200, {
        items: [entry({ action: 'EXPORT_RESET', companyId: GONE, companyName: null })],
        nextCursor: null,
      }),
    });
    renderAt('/platform/audit');

    expect(await screen.findByRole('heading', { name: 'Sign-ins and actions' })).toBeInTheDocument();
    const table = await screen.findByRole('table');
    let rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('No matching admin');
    expect(rows[0]).toHaveTextContent('Sign-in failed');
    expect(rows[0]).toHaveTextContent('198.51.100.2');
    expect(rows[1]).toHaveTextContent('Op Admin');
    expect(rows[1]).toHaveTextContent('Payment recorded');
    expect(within(rows[1]!).getByRole('link', { name: 'Acme Builders' })).toHaveAttribute('href', `/platform/companies/${COMPANY}`);
    // The browser's zone, whatever it is: the cell is that instant's local time in Western digits.
    expect(rows[1]).toHaveTextContent(localTime('2026-12-11T09:30:00.000Z'));

    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await within(table).findByText('Export allowed again')).toBeInTheDocument();
    rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    // A company that no longer exists keeps its id.
    expect(rows[2]).toHaveTextContent(GONE);
    expect(callsTo(api, '/platform/audit?cursor=cursor-1')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('is reached from the console header', async () => {
    stubApi({
      '/platform/companies': reply(200, { companies: [] }),
      '/platform/payment-events/unmatched': reply(200, { events: [] }),
      '/platform/audit': reply(200, { items: [], nextCursor: null }),
    });
    renderAt('/platform');
    await userEvent.click(await screen.findByRole('link', { name: 'Sign-ins and actions' }));
    expect(await screen.findByText('Nothing recorded yet.')).toBeInTheDocument();
  });

  it('shows the action code itself when it has no label', async () => {
    stubApi({ '/platform/audit': reply(200, { items: [entry({ action: 'SOME_FUTURE_ACTION' })], nextCursor: null }) });
    renderAt('/platform/audit');
    expect(await screen.findByText('SOME_FUTURE_ACTION')).toBeInTheDocument();
  });

  it('writes the time in Western digits as YYYY-MM-DD HH:mm in the given zone, in Arabic too', async () => {
    expect(localTime('2026-12-11T09:30:00.000Z', 'Africa/Nairobi')).toBe('2026-12-11 12:30');
    expect(localTime('2026-12-31T22:05:00.000Z', 'UTC')).toBe('2026-12-31 22:05');
    await setLocale('ar');
    expect(localTime('2026-12-11T09:30:00.000Z', 'Africa/Nairobi')).toBe('2026-12-11 12:30');
  });

  it.each([['en', enPlatform], ['ar', arPlatform]] as const)('%s labels every PLATFORM_AUDIT_ACTIONS code', (_lang, platform) => {
    const labels = platform.audit.actions as Record<string, string>;
    expect(PLATFORM_AUDIT_ACTIONS.filter((code) => !labels[code]?.trim())).toEqual([]);
    expect(Object.keys(labels).sort()).toEqual([...PLATFORM_AUDIT_ACTIONS].sort());
  });
});
