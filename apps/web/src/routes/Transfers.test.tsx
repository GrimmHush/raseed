import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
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

/** A status badge, not the status filter's option of the same name. */
const BADGE = { ignore: 'option, script, style' };

function Where() {
  const { search } = useLocation();
  return <output data-testid="search">{search}</output>;
}

function open(role: string, handlers: Parameters<typeof stubApi>[0], entry = '/transfers') {
  const mock = stubApi({ '/auth/refresh': session(role), '/projects': reply(200, { projects: [] }), ...handlers });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={[entry]}><Transfers /><Where /></MemoryRouter>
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
    await screen.findByText('In transit', BADGE);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('an empty list offers New transfer to a role that may dispatch', async () => {
    open('STOREKEEPER', { '/transfers?direction=incoming': page(), '/transfers?direction=outgoing': page() });
    const empty = await screen.findByTestId('empty-state');
    expect(empty).toHaveTextContent('No transfers here yet.');
    expect(empty).toHaveTextContent('To send stock to another project, start a new transfer.');
    expect(within(empty).getByRole('link', { name: 'New transfer' })).toHaveAttribute('href', '/transfers/new');
  });

  it('an empty list offers no transfer to a role that may not dispatch', async () => {
    open('MANAGEMENT', { '/transfers': page() });
    const empty = await screen.findByTestId('empty-state');
    expect(empty).toHaveTextContent('Transfers to and from your projects appear here.');
    expect(within(empty).queryByRole('link')).not.toBeInTheDocument();
  });

  it('a storekeeper has Incoming and Outgoing tabs and no All tab', async () => {
    const mock = open('STOREKEEPER', { '/transfers?direction=incoming': page(row()), '/transfers?direction=outgoing': page() });
    expect(await screen.findByText('In transit', BADGE)).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Incoming', 'Outgoing']);
    await userEvent.setup().click(screen.getByRole('tab', { name: 'Outgoing' }));
    expect(await screen.findByText('No transfers here yet.')).toBeInTheDocument();
    expect(callsTo(mock, '/transfers?direction=outgoing')).toHaveLength(1);
  });

  it('a company-wide role gets an All tab and a project filter', async () => {
    open('MANAGEMENT', { '/transfers': page(row()) });
    expect(await screen.findByText('In transit', BADGE)).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['All', 'Incoming', 'Outgoing']);
    expect(screen.getByLabelText('Project')).toBeInTheDocument();
    // Status and Project sit side by side from sm up.
    const filters = screen.getByTestId('transfer-filters');
    expect(filters).toHaveClass('sm:grid-cols-2');
    expect(filters).toContainElement(screen.getByLabelText('Status'));
    expect(filters).toContainElement(screen.getByLabelText('Project'));
  });

  // The dashboard's in-transit figure links here (checklist 01). IN_TRANSIT is the address's name for DISPATCHED.
  it('?status=IN_TRANSIT opens on that filter', async () => {
    const mock = open('MANAGEMENT', { '/transfers?status=DISPATCHED': page(row()), '/transfers': page(row({ id: 'b', status: 'RECEIVED' })) }, '/transfers?status=IN_TRANSIT');
    expect(await screen.findByText('In transit', BADGE)).toBeInTheDocument();
    expect(screen.getByLabelText('Status')).toHaveValue('IN_TRANSIT');
    expect(callsTo(mock, '/transfers?status=DISPATCHED')).toHaveLength(1);
    expect(callsTo(mock, '/transfers')).toHaveLength(0);
    // Clearing the filter clears it from the address too.
    await userEvent.setup().selectOptions(screen.getByLabelText('Status'), 'All statuses');
    expect(await screen.findByText('Received', BADGE)).toBeInTheDocument();
    expect(callsTo(mock, '/transfers')).toHaveLength(1);
    expect(screen.getByTestId('search')).toHaveTextContent(/^$/);
  });

  // The installed app's manifest shortcut (M13).
  it('?tab=incoming opens a company-wide role on Incoming', async () => {
    const mock = open('MANAGEMENT', { '/transfers?direction=incoming': page(row()), '/transfers': page() }, '/transfers?tab=incoming');
    expect(await screen.findByText('In transit', BADGE)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Incoming' })).toHaveAttribute('aria-selected', 'true');
    expect(callsTo(mock, '/transfers?direction=incoming')).toHaveLength(1);
  });

  it('a scoped role gets the status filter on its direction tab, and choosing one writes the address', async () => {
    const mock = open('STOREKEEPER', {
      '/transfers?direction=incoming': page(row({ status: 'RECEIVED' })),
      '/transfers?direction=incoming&status=CANCELLED': page(row({ status: 'CANCELLED' })),
    });
    expect(await screen.findByText('Received', BADGE)).toBeInTheDocument();
    await userEvent.setup().selectOptions(screen.getByLabelText('Status'), 'Cancelled');
    expect(await screen.findByText('Cancelled', BADGE)).toBeInTheDocument();
    expect(callsTo(mock, '/transfers?direction=incoming&status=CANCELLED')).toHaveLength(1);
    expect(screen.getByTestId('search')).toHaveTextContent('?status=CANCELLED');
  });

  it('an unknown status in the address is ignored', async () => {
    const mock = open('MANAGEMENT', { '/transfers': page(row()) }, '/transfers?status=LOST');
    expect(await screen.findByText('In transit', BADGE)).toBeInTheDocument();
    expect(screen.getByLabelText('Status')).toHaveValue('');
    expect(callsTo(mock, '/transfers')).toHaveLength(1);
  });

  // A status named like an Object.prototype member must not resolve through the prototype chain and be sent.
  it('?status=constructor is ignored like any unknown status', async () => {
    const mock = open('MANAGEMENT', { '/transfers': page(row()) }, '/transfers?status=constructor');
    const listCalls = () => mock.mock.calls.map(([url]) => String(url)).filter((url) => url.includes('/transfers'));
    await waitFor(() => expect(listCalls()).not.toEqual([]));
    expect(listCalls().filter((url) => url.includes('status='))).toEqual([]);
    expect(await screen.findByText('In transit', BADGE)).toBeInTheDocument();
    const status = screen.getByLabelText('Status');
    expect(status).toHaveValue('');
    expect((status as HTMLSelectElement).selectedOptions[0]).toHaveTextContent('All statuses');
    expect(callsTo(mock, '/transfers')).toHaveLength(1);
  });

  it("the list's red badge shows the discrepancy value with Western digits in Arabic", async () => {
    await setLocale('ar');
    open('STOREKEEPER', {
      '/transfers?direction=incoming': page(row({ status: 'PARTIALLY_RECEIVED', hasDiscrepancy: true, discrepancyValue: '1234.5' })),
    });
    const badge = await screen.findByText(/ناقص/, BADGE);
    expect(badge.textContent).toBe('ناقص 1,234.50');
    expect(badge.className).toContain('bg-danger-50');
    expect(badge.textContent).not.toMatch(/[٠-٩]/);
  });

  it('shows the in-transit, received and cancelled badges in their tones', async () => {
    open('MANAGEMENT', {
      '/transfers': page(row({ id: 'a' }), row({ id: 'b', status: 'RECEIVED' }), row({ id: 'c', status: 'CANCELLED' })),
    });
    await waitFor(() => expect(screen.getByText('In transit', BADGE).className).toContain('warning'));
    expect(screen.getByText('Received', BADGE).className).toContain('success');
    expect(screen.getByText('Cancelled', BADGE).className).toContain('slate');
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
