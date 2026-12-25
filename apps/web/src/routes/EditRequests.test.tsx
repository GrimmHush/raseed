import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { COMPANY_ZONE, LATE, NAIROBI_DAY, pinProcessTimeZone } from '../test/timeZone';
import { EditRequests } from './EditRequests';

const sessionAs = (role: string) =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: null },
    company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: COMPANY_ZONE },
  });

const movement = {
  id: 'm1', type: 'RECEIPT', direction: 'IN', projectId: 'p1', itemId: 'i1', qty: '100', unitPrice: '700',
  occurredAt: '2026-11-03T12:00:00.000Z', createdAt: '2026-11-03T12:00:00.000Z', voided: false, docNo: null,
  item: { id: 'i1', code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت' },
};
const request = (id: string, over: Record<string, unknown> = {}) => ({
  id, kind: 'CORRECT', status: 'PENDING', reason: 'Typo in quantity', createdAt: '2026-11-04T09:00:00.000Z',
  proposed: { qty: '90', unitPrice: '700.0000', occurredAt: '2026-11-03T12:00:00.000Z' },
  requestedBy: { id: 'k', name: 'Karim' }, project: { id: 'p1', name: 'Site A' }, movement, ...over,
});

function open(role: string, handlers: Parameters<typeof stubApi>[0] = {}) {
  const mock = stubApi({
    '/auth/refresh': sessionAs(role),
    '/edit-requests/pending-count': reply(200, { count: 2 }),
    ...handlers,
  });
  render(
    <AuthProvider>
      <MemoryRouter><EditRequests /></MemoryRouter>
    </AuthProvider>,
  );
  return mock;
}

describe('EditRequests as the stores manager', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  const queue = (items: unknown[]) => reply(200, { items, nextCursor: null });

  it('has one page heading', async () => {
    open('STORES_MANAGER', { '/edit-requests?status=PENDING': queue([request('r1')]) });
    await screen.findByText('Cement');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  // Checklist 01: a clear back path. The queue is reached from an alert or the menu, so back is home (each role's own, D-100).
  it('TransferNew and EditRequests have a back link: the edit requests back home', async () => {
    open('STORES_MANAGER', { '/edit-requests?status=PENDING': queue([request('r1')]) });
    await screen.findByText('Cement');
    expect(screen.getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
  });

  it('asks for the pending queue and shows each request beside the original', async () => {
    const mock = open('STORES_MANAGER', { '/edit-requests?status=PENDING': queue([request('r1')]) });
    expect(await screen.findByText('Cement')).toBeInTheDocument();
    expect(callsTo(mock, '/edit-requests?status=PENDING')).toHaveLength(1);
    expect(screen.getByText('Typo in quantity')).toBeInTheDocument();
    // Every request names its project, from the request itself.
    expect(screen.getByTestId('edit-request')).toHaveTextContent('Project: Site A');
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeInTheDocument();
  });

  it('the changed fields are highlighted in the comparison', async () => {
    open('STORES_MANAGER', { '/edit-requests?status=PENDING': queue([request('r1')]) });
    const row = await screen.findByTestId('edit-request');
    const cell = (field: string) => row.querySelector(`[data-field="${field}"]`)!;
    expect(cell('qty')).toHaveAttribute('data-changed', 'true');
    // 700 and 700.0000 are the same number; only the quantity moved.
    expect(cell('unitPrice')).toHaveAttribute('data-changed', 'false');
    expect(cell('date')).toHaveAttribute('data-changed', 'false');
    expect(cell('qty')).toHaveTextContent('90');
  });

  it('compares the supplier and the delivery note when either side has one (D-217)', async () => {
    const paper = { movement: { ...movement, supplier: 'Bamburi', docNo: 'DN-42' }, proposed: { qty: '100', unitPrice: '700', occurredAt: movement.occurredAt, supplier: 'Bamburi', docNo: 'DN-24' } };
    open('STORES_MANAGER', { '/edit-requests?status=PENDING': queue([request('r1', paper)]) });
    const row = await screen.findByTestId('edit-request');
    const cell = (field: string) => row.querySelector(`[data-field="${field}"]`)!;
    expect(cell('supplier')).toHaveAttribute('data-changed', 'false');
    expect(cell('docNo')).toHaveAttribute('data-changed', 'true');
    expect(cell('docNo')).toHaveTextContent('DN-24');
  });

  it('approve calls the endpoint and removes the request from the queue', async () => {
    const mock = open('STORES_MANAGER', {
      '/edit-requests?status=PENDING': queue([request('r1'), request('r2')]),
      '/edit-requests/r1/approve': reply(201, request('r1', { status: 'APPROVED' })),
    });
    const first = (await screen.findAllByTestId('edit-request'))[0]!;
    fireEvent.change(within(first).getByLabelText('Note (optional)'), { target: { value: 'ok' } });
    fireEvent.click(within(first).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(screen.getAllByTestId('edit-request')).toHaveLength(1));
    expect(bodyOf(callsTo(mock, '/edit-requests/r1/approve')[0])).toEqual({ note: 'ok' });
  });

  it('an empty queue says where requests come from', async () => {
    open('STORES_MANAGER', { '/edit-requests?status=PENDING': queue([]) });
    const empty = await screen.findByTestId('empty-state');
    expect(empty).toHaveTextContent('No requests are waiting.');
    expect(empty).toHaveTextContent('When a storekeeper asks to change a movement, the request appears here for you to approve or reject.');
  });

  it('reject asks for the reason its sender will read, then removes the request (D-218)', async () => {
    const mock = open('STORES_MANAGER', {
      '/edit-requests?status=PENDING': queue([request('r1')]),
      '/edit-requests/r1/reject': reply(201, request('r1', { status: 'REJECTED' })),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Karim will see your reason.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject request' }));
    expect(within(dialog).getByText('Give a reason of at least 3 characters.')).toBeInTheDocument();
    expect(callsTo(mock, '/edit-requests/r1/reject')).toHaveLength(0);
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: ' Count it again ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject request' }));
    expect(await screen.findByText('No requests are waiting.')).toBeInTheDocument();
    expect(bodyOf(callsTo(mock, '/edit-requests/r1/reject')[0])).toEqual({ note: 'Count it again' });
  });

  it('an approval error MOVEMENT_ALREADY_VOIDED renders translated and keeps the row', async () => {
    open('STORES_MANAGER', {
      '/edit-requests?status=PENDING': queue([request('r1')]),
      '/edit-requests/r1/approve': reply(409, { code: 'MOVEMENT_ALREADY_VOIDED' }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    const row = screen.getByTestId('edit-request');
    expect(await within(row).findByRole('alert')).toHaveTextContent('This movement is already voided. Reload the page to see it.');
    expect(screen.getAllByTestId('edit-request')).toHaveLength(1);
    expect(within(row).getByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it('a void request shows no field comparison', async () => {
    open('STORES_MANAGER', { '/edit-requests?status=PENDING': queue([request('r1', { kind: 'VOID', proposed: null })]) });
    expect(await screen.findByText('Void this movement.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('the manager queue shows an ISSUE request and approves it', async () => {
    const issueRequest = request('r1', {
      kind: 'ISSUE',
      reason: 'Over plan for slab',
      movement: null,
      proposed: { projectId: 'p1', itemId: 'i1', qty: '5', occurredAt: '2026-11-03T12:00:00.000Z', block: 'Block A' },
    });
    const mock = open('STORES_MANAGER', {
      '/edit-requests?status=PENDING': queue([issueRequest]),
      '/catalog/items/i1': reply(200, { id: 'i1', code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', unit: 'bag' }),
      '/edit-requests/r1/approve': reply(201, request('r1', { status: 'APPROVED' })),
    });
    const row = await screen.findByTestId('edit-request');
    // The item arrives from its own read: the proposal carries only its id.
    expect(await within(row).findByText('CEM-01')).toBeInTheDocument();
    expect(within(row).getByText('Cement')).toBeInTheDocument();
    expect(within(row).getByText('New issue', { exact: false })).toBeInTheDocument();
    expect(within(row).getByText('Over plan for slab')).toBeInTheDocument();
    expect(row).toHaveTextContent('Requested by');
    expect(row).toHaveTextContent('Karim');
    expect(row).toHaveTextContent('5');
    expect(row).toHaveTextContent('Block A');
    // The project the issue is for: an ISSUE request has no movement to read it from.
    expect(row).toHaveTextContent('Project: Site A');
    expect(within(row).queryByRole('table')).not.toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(screen.queryByTestId('edit-request')).not.toBeInTheDocument());
    expect(callsTo(mock, '/edit-requests/r1/approve')).toHaveLength(1);
  });

  it('an ISSUE request whose item cannot be read says so, keeps Approve disabled and Reject available', async () => {
    const issueRequest = request('r1', { kind: 'ISSUE', movement: null, proposed: { itemId: 'i1', qty: '5', occurredAt: '2026-11-03T12:00:00.000Z' } });
    const mock = open('STORES_MANAGER', {
      '/edit-requests?status=PENDING': queue([issueRequest]),
      '/catalog/items/i1': reply(404, { code: 'NOT_FOUND' }),
    });
    const row = await screen.findByTestId('edit-request');
    expect(await within(row).findByRole('alert')).toHaveTextContent('Item unavailable');
    expect(row).toHaveTextContent('i1');
    expect(within(row).getByText('Typo in quantity')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(within(row).getByRole('button', { name: 'Reject' })).toBeEnabled();
    expect(callsTo(mock, '/edit-requests/r1/approve')).toHaveLength(0);
  });
});

describe('EditRequests as a storekeeper', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('an empty list says how to ask for a change, and opens the catalog', async () => {
    open('STOREKEEPER', { '/edit-requests': reply(200, { items: [], nextCursor: null }) });
    const empty = await screen.findByTestId('empty-state');
    expect(empty).toHaveTextContent('You have not made any requests.');
    expect(empty).toHaveTextContent("To ask for a change, open the item's card and choose Request change on the movement.");
    expect(within(empty).getByRole('link', { name: 'Open the catalog' })).toHaveAttribute('href', '/items');
  });

  it("the storekeeper's list offers Cancel only on PENDING", async () => {
    const mock = open('STOREKEEPER', {
      '/edit-requests': reply(200, {
        items: [
          request('r1'),
          request('r2', { status: 'APPROVED', decisionNote: 'Fine' }),
          request('r3', { status: 'REJECTED' }),
          request('r4', { status: 'CANCELLED' }),
        ],
        nextCursor: null,
      }),
      '/edit-requests/r1/cancel': reply(201, request('r1', { status: 'CANCELLED' })),
    });
    const rows = await screen.findAllByTestId('edit-request');
    expect(rows).toHaveLength(4);
    expect(screen.getAllByRole('button', { name: 'Cancel request' })).toHaveLength(1);
    expect(within(rows[0]!).getByText('Pending')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Approved')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Fine')).toBeInTheDocument();
    // The storekeeper's list is not a queue: no filter, and no decision controls.
    expect(callsTo(mock, '/edit-requests')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel request' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel request' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel request' })).not.toBeInTheDocument());
    expect(within(screen.getAllByTestId('edit-request')[0]!).getByText('Cancelled')).toBeInTheDocument();
  });

  it('shows what was asked for, who decided and why it was rejected (D-218)', async () => {
    open('STOREKEEPER', {
      '/edit-requests': reply(200, { items: [request('r1', { status: 'REJECTED', decisionNote: 'Count it again', decidedBy: { id: 'm', name: 'Amina' } })], nextCursor: null }),
    });
    const row = await screen.findByTestId('edit-request');
    expect(row.querySelector('[data-field="qty"]')).toHaveTextContent('90');
    expect(row).toHaveTextContent('Decided by: Amina');
    expect(row).toHaveTextContent('Why it was rejected: Count it again');
  });

  it('marks a new answer, and tells the server once that it was shown (D-219)', async () => {
    const mock = open('STOREKEEPER', {
      '/edit-requests': reply(200, { items: [request('r1', { status: 'APPROVED', decisionNew: true }), request('r2', { status: 'APPROVED', decisionNew: false }), request('r3')], nextCursor: null }),
      '/edit-requests/seen': reply(204),
    });
    const rows = await screen.findAllByTestId('edit-request');
    expect(within(rows[0]!).getByText('New')).toBeInTheDocument();
    expect(within(rows[1]!).queryByText('New')).not.toBeInTheDocument();
    await waitFor(() => expect(callsTo(mock, '/edit-requests/seen')).toHaveLength(1));
    expect(bodyOf(callsTo(mock, '/edit-requests/seen')[0])).toEqual({ ids: ['r1'] });
  });

  it('asks before cancelling own request', async () => {
    const mock = open('STOREKEEPER', {
      '/edit-requests': reply(200, { items: [request('r1')], nextCursor: null }),
      '/edit-requests/r1/cancel': reply(201, request('r1', { status: 'CANCELLED' })),
    });
    await screen.findAllByTestId('edit-request');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel request' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel this edit request?' });
    expect(dialog).toHaveTextContent('The movement stays as recorded. You can send a new request.');
    expect(callsTo(mock, '/edit-requests/r1/cancel')).toHaveLength(0);
    // The dismiss button does not read "Cancel" beside "Cancel request".
    expect(within(dialog).queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep request' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(callsTo(mock, '/edit-requests/r1/cancel')).toHaveLength(0);
    expect(within(screen.getByTestId('edit-request')).getByText('Pending')).toBeInTheDocument();
  });
});

describe('EditRequests dates (D-024)', () => {
  pinProcessTimeZone('UTC');
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  const late = request('r1', {
    createdAt: LATE,
    movement: { ...movement, occurredAt: LATE },
    proposed: { qty: '90', unitPrice: '700', occurredAt: LATE },
  });

  it("dates the request, the movement and the comparison in the company's zone (queue)", async () => {
    open('STORES_MANAGER', { '/edit-requests?status=PENDING': reply(200, { items: [late], nextCursor: null }) });
    const row = await screen.findByTestId('edit-request');
    expect(row.textContent).toContain(`Karim · ${NAIROBI_DAY}`);
    const date = row.querySelector('[data-field="date"]')!;
    expect(date).toHaveTextContent(NAIROBI_DAY);
    expect(date).toHaveAttribute('data-changed', 'false');
    expect(row.textContent).not.toContain('2026-11-18');
  });

  it("dates a storekeeper's own request in the company's zone", async () => {
    open('STOREKEEPER', { '/edit-requests': reply(200, { items: [late], nextCursor: null }) });
    await screen.findByText('Cement');
    expect(document.body.textContent).toContain(NAIROBI_DAY);
    expect(document.body.textContent).not.toContain('2026-11-18');
  });
});
