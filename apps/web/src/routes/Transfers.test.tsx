import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { COMPANY_ZONE, LATE, NAIROBI_DAY, pinProcessTimeZone } from '../test/timeZone';
import { Transfers } from './Transfers';

const row = (over: Record<string, unknown> = {}) => ({
  id: 't1', status: 'DISPATCHED', from: { id: 'p1', name: 'Westlands' }, to: { id: 'p2', name: 'Karen' },
  occurredAt: '2026-11-10T09:00:00.000Z', receivedAt: null, lineCount: 2, hasDiscrepancy: false, discrepancyValue: '0', ...over,
});
const page = (...items: ReturnType<typeof row>[]) => reply(200, { items, nextCursor: null });
const session = (role: string) =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: 'p1' },
    company: { id: 'c', name: 'Co', defaultLocale: 'en', timezone: COMPANY_ZONE },
  });

function open(role: string, handlers: Parameters<typeof stubApi>[0]) {
  const mock = stubApi({ '/auth/refresh': session(role), '/projects': reply(200, { projects: [] }), ...handlers });
  render(
    <AuthProvider>
      <MemoryRouter><Transfers /></MemoryRouter>
    </AuthProvider>,
  );
  return mock;
}

describe('Transfers list', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('has one page heading', async () => {
    open('STOREKEEPER', { '/transfers?direction=incoming': page(row()), '/transfers?direction=outgoing': page() });
    await screen.findByText('In transit');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('a storekeeper has Incoming and Outgoing tabs and no All tab', async () => {
    const mock = open('STOREKEEPER', { '/transfers?direction=incoming': page(row()), '/transfers?direction=outgoing': page() });
    expect(await screen.findByText('In transit')).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Incoming', 'Outgoing']);
    await userEvent.setup().click(screen.getByRole('tab', { name: 'Outgoing' }));
    expect(await screen.findByText('No transfers here yet.')).toBeInTheDocument();
    expect(callsTo(mock, '/transfers?direction=outgoing')).toHaveLength(1);
  });

  it('a company-wide role gets an All tab and a project filter', async () => {
    open('MANAGEMENT', { '/transfers': page(row()) });
    expect(await screen.findByText('In transit')).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['All', 'Incoming', 'Outgoing']);
    expect(screen.getByLabelText('Project')).toBeInTheDocument();
  });

  it("the list's red badge shows the discrepancy value with Western digits in Arabic", async () => {
    await setLocale('ar');
    open('STOREKEEPER', {
      '/transfers?direction=incoming': page(row({ status: 'PARTIALLY_RECEIVED', hasDiscrepancy: true, discrepancyValue: '1234.5' })),
    });
    const badge = await screen.findByText(/ناقص/);
    expect(badge.textContent).toBe('ناقص 1,234.50');
    expect(badge.className).toContain('bg-danger-50');
    expect(badge.textContent).not.toMatch(/[٠-٩]/);
  });

  it('shows the in-transit, received and cancelled badges in their tones', async () => {
    open('MANAGEMENT', {
      '/transfers': page(row({ id: 'a' }), row({ id: 'b', status: 'RECEIVED' }), row({ id: 'c', status: 'CANCELLED' })),
    });
    await waitFor(() => expect(screen.getByText('In transit').className).toContain('warning'));
    expect(screen.getByText('Received').className).toContain('success');
    expect(screen.getByText('Cancelled').className).toContain('slate');
  });
});

describe('Transfers list dates (D-024)', () => {
  pinProcessTimeZone('UTC');
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it("dates a transfer in the company's zone, not by slicing the instant", async () => {
    open('MANAGEMENT', { '/transfers': page(row({ occurredAt: LATE })) });
    expect(await screen.findByText(NAIROBI_DAY)).toBeInTheDocument();
    expect(screen.queryByText('2026-11-18')).not.toBeInTheDocument();
  });
});
