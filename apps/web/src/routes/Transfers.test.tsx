import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { callsTo, deferred, reply, stubApi } from '../test/stubApi';
import { COMPANY_ZONE, LATE, NAIROBI_DAY, pinProcessTimeZone } from '../test/timeZone';
import { OfflineProvider } from '../offline/OfflineProvider';
import { P1, P2, referenceData, seedReference, seedSnapshot, unreachable } from '../test/offlineFixtures';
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
const BADGE = { ignore: 'option, script, style, bdi' };

function Where() {
  const { search } = useLocation();
  return <output data-testid="search">{search}</output>;
}

/** Renders its children once the session is known, as the route guard does: the filters are read at mount, for a user. */
function SignedIn({ children }: { children: React.ReactNode }) {
  const { session } = useAuth();
  return session ? <>{children}</> : null;
}

function open(role: string, handlers: Parameters<typeof stubApi>[0], entry = '/transfers') {
  const mock = stubApi({ '/auth/refresh': session(role), '/projects': reply(200, { projects: [] }), ...handlers });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={[entry]}><SignedIn><Transfers /></SignedIn><Where /></MemoryRouter>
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

  it('offers one in-transit help tip under the header, not one per row', async () => {
    open('STOREKEEPER', { '/transfers?direction=incoming': page(row(), row({ id: 't2' })), '/transfers?direction=outgoing': page() });
    await screen.findAllByText('In transit', BADGE);
    expect(screen.getAllByRole('button', { name: 'What does in transit mean?' })).toHaveLength(1);
  });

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
    expect(screen.getByRole('radiogroup', { name: 'Transfer direction' })).toBeInTheDocument();
    expect(screen.getAllByRole('radio').map((t) => t.textContent)).toEqual(['Incoming', 'Outgoing']);
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Outgoing' }));
    expect(await screen.findByText('No transfers here yet.')).toBeInTheDocument();
    expect(callsTo(mock, '/transfers?direction=outgoing')).toHaveLength(1);
  });

  it('arrow keys change the direction and reload the list', async () => {
    const mock = open('STOREKEEPER', { '/transfers?direction=incoming': page(row()), '/transfers?direction=outgoing': page() });
    await screen.findByText('In transit', BADGE);
    const user = userEvent.setup();
    screen.getByRole('radio', { name: 'Incoming' }).focus();
    await user.keyboard('{ArrowRight}');
    const outgoing = screen.getByRole('radio', { name: 'Outgoing' });
    expect(outgoing).toHaveAttribute('aria-checked', 'true');
    expect(outgoing).toHaveFocus();
    expect(await screen.findByText('No transfers here yet.')).toBeInTheDocument();
    expect(callsTo(mock, '/transfers?direction=outgoing')).toHaveLength(1);
  });

  it('arrow keys follow the visual order in Arabic', async () => {
    await setLocale('ar');
    const mock = open('STOREKEEPER', { '/transfers?direction=incoming': page(row()), '/transfers?direction=outgoing': page() });
    const [incoming, outgoing] = await screen.findAllByRole('radio');
    await waitFor(() => expect(callsTo(mock, '/transfers?direction=incoming')).toHaveLength(1));
    const user = userEvent.setup();
    incoming!.focus();
    // In rtl the second option sits to the left of the first: Left goes forward, Right goes back.
    await user.keyboard('{ArrowLeft}');
    expect(outgoing).toHaveAttribute('aria-checked', 'true');
    expect(outgoing).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(incoming).toHaveAttribute('aria-checked', 'true');
  });

  it('a slow answer for the previous direction does not replace the current list', async () => {
    const slow = deferred<ReturnType<typeof page>>();
    open('STOREKEEPER', { '/transfers?direction=incoming': () => slow.promise, '/transfers?direction=outgoing': page(row({ id: 'out', to: { id: 'p3', name: 'Embakasi' } })) });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: 'Outgoing' }));
    expect(await screen.findByText(/Embakasi/)).toBeInTheDocument();
    slow.resolve(page(row({ id: 'in', to: { id: 'p4', name: 'Nakuru' } })));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText(/Nakuru/)).not.toBeInTheDocument();
    expect(screen.getByText(/Embakasi/)).toBeInTheDocument();
  });

  it('a company-wide role gets an All tab and a project filter', async () => {
    open('MANAGEMENT', { '/transfers': page(row()) });
    expect(await screen.findByText('In transit', BADGE)).toBeInTheDocument();
    expect(screen.getAllByRole('radio').map((t) => t.textContent)).toEqual(['All', 'Incoming', 'Outgoing']);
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
    expect(screen.getByRole('radio', { name: 'Incoming' })).toHaveAttribute('aria-checked', 'true');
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

describe('Transfers remembered filters and chips (M23)', () => {
  const STORE = 'raseed.filters.u.transfers';
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const projects = reply(200, { projects: [{ id: P1, name: 'Westlands', status: 'ACTIVE' }, { id: P2, name: 'Karen', status: 'ACTIVE' }] });

  it('restores the last direction, status and project online, and asks once', async () => {
    localStorage.setItem(STORE, JSON.stringify({ tab: 'outgoing', status: 'CANCELLED', projectId: P2 }));
    const url = `/transfers?direction=outgoing&status=CANCELLED&projectId=${P2}`;
    const mock = open('MANAGEMENT', { '/projects': projects, [url]: page(row({ status: 'CANCELLED' })) });
    expect(await screen.findByText('Cancelled', BADGE)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Outgoing' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText('Status')).toHaveValue('CANCELLED');
    expect(callsTo(mock, url)).toHaveLength(1);
    expect(mock.mock.calls.map(([u]) => String(u)).filter((u) => u.includes('/transfers'))).toHaveLength(1);
  });

  it('?status=IN_TRANSIT beats the stored status', async () => {
    localStorage.setItem(STORE, JSON.stringify({ status: 'CANCELLED' }));
    const mock = open('MANAGEMENT', { '/transfers?status=DISPATCHED': page(row()) }, '/transfers?status=IN_TRANSIT');
    expect(await screen.findByText('In transit', BADGE)).toBeInTheDocument();
    expect(screen.getByLabelText('Status')).toHaveValue('IN_TRANSIT');
    expect(callsTo(mock, '/transfers?status=DISPATCHED')).toHaveLength(1);
    expect(callsTo(mock, '/transfers?status=CANCELLED')).toHaveLength(0);
    expect(screen.getByTestId('search')).toHaveTextContent('?status=IN_TRANSIT');
  });

  it('?tab=incoming from the installed shortcut still opens incoming', async () => {
    localStorage.setItem(STORE, JSON.stringify({ tab: 'outgoing' }));
    const mock = open('MANAGEMENT', { '/transfers?direction=incoming': page(row()) }, '/transfers?tab=incoming');
    expect(await screen.findByText('In transit', BADGE)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Incoming' })).toHaveAttribute('aria-checked', 'true');
    expect(callsTo(mock, '/transfers?direction=incoming')).toHaveLength(1);
  });

  it('choosing a direction is remembered', async () => {
    open('MANAGEMENT', { '/transfers': page(), '/transfers?direction=outgoing': page() });
    await userEvent.setup().click(await screen.findByRole('radio', { name: 'Outgoing' }));
    expect(screen.getByTestId('search')).toHaveTextContent('?tab=outgoing');
    expect(JSON.parse(localStorage.getItem(STORE)!)).toEqual({ tab: 'outgoing' });
  });

  it('removing the status chip lists every status', async () => {
    const mock = open('MANAGEMENT', { '/transfers?status=CANCELLED': page(row({ status: 'CANCELLED' })), '/transfers': page(row({ id: 'b', status: 'RECEIVED' })) }, '/transfers?status=CANCELLED');
    await screen.findByText('Cancelled', BADGE);
    fireEvent.click(screen.getByRole('button', { name: /Remove filter Status: .*Cancelled/ }));
    expect(await screen.findByText('Received', BADGE)).toBeInTheDocument();
    const last = String(callsTo(mock, '/transfers').at(-1)?.[0]);
    expect(last).not.toContain('status');
    expect(screen.queryByRole('list', { name: 'Active filters' })).not.toBeInTheDocument();
    expect(localStorage.getItem(STORE)).toBeNull();
  });

  it('a project chip names the project and removes it', async () => {
    const mock = open('MANAGEMENT', { '/projects': projects, [`/transfers?projectId=${P1}`]: page(row()), '/transfers': page(row({ id: 'b', status: 'RECEIVED' })) }, `/transfers?projectId=${P1}`);
    await screen.findByText('In transit', BADGE);
    fireEvent.click(await screen.findByRole('button', { name: /Remove filter Project: .*Westlands/ }));
    expect(await screen.findByText('Received', BADGE)).toBeInTheDocument();
    expect(String(callsTo(mock, '/transfers').at(-1)?.[0])).not.toContain('projectId');
  });
});

describe('Transfers offline ignores stored filters (M23)', () => {
  const STORE = 'raseed.filters.u.transfers';
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('offline shows the cached incoming list and stores nothing', async () => {
    await seedReference(referenceData());
    await seedSnapshot('MANAGEMENT');
    localStorage.setItem(STORE, JSON.stringify({ tab: 'outgoing', status: 'CANCELLED', projectId: P2 }));
    const before = localStorage.getItem(STORE);
    stubApi({ '/auth/refresh': unreachable });
    render(
      <AuthProvider>
        <OfflineProvider><MemoryRouter initialEntries={['/transfers']}><SignedIn><Transfers /></SignedIn><Where /></MemoryRouter></OfflineProvider>
      </AuthProvider>,
    );
    expect(await screen.findByRole('link', { name: /Karen.* to .*Westlands/ })).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Status')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Active filters' })).not.toBeInTheDocument();
    expect(screen.getByTestId('search')).toHaveTextContent(/^$/);
    expect(localStorage.getItem(STORE)).toBe(before);
    expect(Object.keys(localStorage).filter((k) => k.startsWith('raseed.filters.'))).toEqual([STORE]);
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
