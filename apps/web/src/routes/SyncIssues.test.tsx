import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, RouterProvider, Routes, createMemoryRouter, useNavigate, useRoutes, type NavigateFunction } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { resolveDeviceId } from '../auth/deviceId';
import { initI18n, setLocale } from '../i18n';
import { db, type SyncIssue } from '../offline/db';
import { OfflineProvider } from '../offline/OfflineProvider';
import { discardIssue, enqueueCommand, listIssues, listMine, notifyOutboxChange } from '../offline/outbox';
import { I1, P1, T1, localDate, referenceData, seedReference, seedSnapshot, sessionReply, unreachable } from '../test/offlineFixtures';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { MovementEntry, prefillFromCommand } from './MovementEntry';
import { movementTags } from './movementTags';
import { SyncIssues } from './SyncIssues';
import { qu, quN } from '../test/qtyUnit';
import { pinProcessTimeZone } from '../test/timeZone';

/** Yesterday, in the company's day, at a set instant: Edit and retry must keep it exactly (B3). */
const AT = `${localDate(-1)}T09:30:00.000Z`;
const ISSUE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

async function seedIssue(over: Partial<SyncIssue> = {}, payload: Record<string, unknown> = {}, type = 'ISSUE'): Promise<void> {
  const command = {
    id: ISSUE_ID, type, payload: { projectId: P1, itemId: I1, qty: '8', occurredAt: AT, ...payload },
    createdAt: new Date(Date.now() - 60_000).toISOString(), userId: 'u', userName: 'Saif', deviceId: await resolveDeviceId(),
  };
  await db.issues.put({
    id: ISSUE_ID, command, userId: 'u', code: 'INSUFFICIENT_STOCK',
    details: { projectId: P1, itemId: I1, available: '5', requested: '8' }, createdAt: new Date().toISOString(), ...over,
  });
}

function render_(handlers: Parameters<typeof stubApi>[0], at = '/sync') {
  const mock = stubApi(handlers);
  render(
    <AuthProvider>
      <OfflineProvider>
        <MemoryRouter initialEntries={[at]}>
          <Routes>
            <Route path="/sync" element={<SyncIssues />} />
            <Route path="/movements/new" element={<MovementEntry />} />
          </Routes>
        </MemoryRouter>
      </OfflineProvider>
    </AuthProvider>,
  );
  return mock;
}

/** Offline mode: the boot refresh cannot reach the server and this device has a snapshot. */
async function openOffline(role = 'STOREKEEPER') {
  await seedSnapshot(role);
  return render_({ '/auth/refresh': unreachable, '/sync/commands': unreachable });
}

function openOnline(handlers: Parameters<typeof stubApi>[0] = {}, at = '/sync') {
  return render_({
    '/auth/refresh': sessionReply('STOREKEEPER'),
    '/sync/reference': reply(200, referenceData()),
    '/sync/commands': reply(200, { results: [] }),
    ...handlers,
  }, at);
}

const ITEM = { id: I1, code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', categoryId: 'c', unit: 'bag', minQty: null, tracksExpiry: false, dimensions: null, pcsPerBox: null, m2PerBox: null, imageUrl: null, notes: null, customFields: null, active: true, createdAt: '', updatedAt: '' };

/** Every read the entry screen makes online. */
const ENTRY_READS: Parameters<typeof stubApi>[0] = {
  '/projects': reply(200, { projects: [{ id: P1, name: 'Westlands', status: 'ACTIVE', extraSeats: 0, storekeeperCanEnterPrices: false, requireApprovalOverPlan: false, createdAt: '', updatedAt: '' }] }),
  '/me': reply(200, { company: { backdateLimitDays: 7 } }),
  '/company': reply(200, { hiddenIssueFields: [] }),
  '/custom-fields?entity=MOVEMENT': reply(200, []),
  [`/projects/${P1}/lists`]: reply(200, { BLOCK: [], FLOOR: [], ELEMENT: [] }),
  [`/stock/balance?itemId=${I1}&projectId=${P1}`]: reply(200, { qty: '5', avgCost: '10', value: '0', provisional: false }),
  [`/catalog/items/${I1}`]: reply(200, ITEM),
};

const issueCard = () => screen.findByTestId('sync-issue');

describe('SyncIssues (D-046, Task 7)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('has one page heading', async () => {
    await seedReference();
    await seedIssue();
    await openOffline();
    await screen.findByTestId('sync-issue');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('shows an INSUFFICIENT_STOCK pre-check refusal with available and requested; Edit and retry with a smaller qty queues a new id and removes the issue', async () => {
    await seedReference();
    await seedIssue();
    await openOffline();
    const u = userEvent.setup();

    const card = await issueCard();
    expect(within(card).getByText('Issue:', { exact: false })).toHaveTextContent('CEM-01 Cement');
    expect(within(card).getByText(`Not enough stock: ${quN('5', 'bag')} available, ${quN('8', 'bag')} requested.`)).toBeInTheDocument();
    expect(within(card).getByText('Westlands')).toBeInTheDocument();

    await u.click(within(card).getByRole('link', { name: 'Edit and retry' }));
    expect(await screen.findByRole('heading', { name: 'Edit and retry' })).toBeInTheDocument();
    // Prefilled from the refused command: type, project, item, qty and date.
    expect(await screen.findByLabelText(/^Quantity/)).toHaveValue('8');
    expect(screen.getByRole('radio', { name: 'Issue' })).toBeChecked();
    expect(screen.getByLabelText('Project')).toHaveValue(P1);
    expect(screen.getByLabelText('Date')).toHaveValue(localDate(-1));
    expect(screen.getByText(/CEM-01/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^Quantity/), { target: { value: '3' } });
    await u.click(screen.getByRole('button', { name: 'Save and retry' }));

    // Back on /sync; the issue is gone and the entry waits under a new id, its instant untouched.
    expect(await screen.findByText('Queued again. It will sync as soon as it can.')).toBeInTheDocument();
    expect(await listIssues('u')).toHaveLength(0);
    const [queued] = await listMine('u');
    expect(queued).toBeDefined();
    expect(queued!.id).not.toBe(ISSUE_ID);
    expect(queued!.type).toBe('ISSUE');
    expect(queued!.payload).toMatchObject({ projectId: P1, itemId: I1, qty: '3', occurredAt: AT });
    expect(await screen.findByText('No sync issues.')).toBeInTheDocument();
  });

  it('a refused custom field is named with its reason, and Edit and retry shows it on the field and asks for it before queueing (D-245)', async () => {
    const data = referenceData();
    await seedReference({ ...data, customFields: data.customFields.map((d) => ({ ...d, required: true })) });
    await seedIssue({ code: 'CUSTOM_FIELD_INVALID', details: { fields: [{ key: 'gate', reason: 'REQUIRED' }, { key: 'old', reason: 'UNKNOWN' }] } }, { qty: '3' });
    await openOffline();
    const u = userEvent.setup();

    const card = await issueCard();
    const lines = within(card).getAllByRole('listitem').map((li) => li.textContent);
    expect(lines).toEqual(['Gate: This field is required.', 'old: This field is not defined.']);

    await u.click(within(card).getByRole('link', { name: 'Edit and retry' }));
    const gate = await screen.findByLabelText('Gate');
    expect(gate).toHaveAccessibleDescription('This field is required.');
    // Named at the top too: on a phone the field is below the first screen.
    expect(screen.getByRole('link', { name: 'Gate: This field is required.' })).toHaveAttribute('href', '#custom-gate');
    await u.click(screen.getByRole('button', { name: 'Save and retry' }));
    expect(await screen.findByRole('link', { name: 'Gate: This field is required.' })).toHaveAttribute('href', '#custom-gate');
    expect(await listMine('u')).toEqual([]);

    await u.type(gate, 'North');
    await u.click(screen.getByRole('button', { name: 'Save and retry' }));
    expect(await screen.findByText('Queued again. It will sync as soon as it can.')).toBeInTheDocument();
    expect((await listMine('u'))[0]!.payload).toMatchObject({ customFields: { gate: 'North' } });
    expect(await listIssues('u')).toEqual([]);
  });

  it('Edit and retry of an issue refused for its block names it at the top and marks the field, until it is changed (D-246)', async () => {
    await seedReference();
    await seedIssue({ code: 'TAG_NOT_IN_PROJECT_LIST', details: { field: 'block', value: 'Block Z' } }, { qty: '3', block: 'Block Z' });
    await openOffline();
    const u = userEvent.setup();
    await u.click(within(await issueCard()).getByRole('link', { name: 'Edit and retry' }));
    const block = await screen.findByLabelText('Block');
    expect(block).toHaveAttribute('aria-invalid', 'true');
    const named = { name: "Block: This value isn't in the project's list. Choose one from the list." };
    expect(screen.getByRole('link', named)).toHaveAttribute('href', '#movement-block');
    fireEvent.change(block, { target: { value: 'Block A' } });
    expect(block).not.toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByRole('link', named)).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Save and retry' }));
    expect(await screen.findByText('Queued again. It will sync as soon as it can.')).toBeInTheDocument();
    expect((await listMine('u'))[0]!.payload).toMatchObject({ block: 'Block A' });
  });

  it('a return refused for its date alone is before its issue, here and on Edit and retry before it is queued again (D-246)', async () => {
    const WRONG = 'A return cannot be dated before the issue it comes from.';
    const source = '44444444-4444-4444-8444-444444444444';
    await seedReference(referenceData({ returnableIssues: [{ projectId: P1, itemId: I1, id: source, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), qty: '10', returnedQty: '0', returnableQty: '10', block: null, element: null }] } as never));
    await seedIssue({ code: 'VALIDATION_FAILED', details: {}, fields: [{ path: 'occurredAt', code: 'custom' }] } as never, { returnReason: 'DAMAGED', sourceMovementId: source, occurredAt: `${localDate(-3)}T09:30:00.000Z` }, 'RETURN_FROM_SITE');
    await openOffline();
    const u = userEvent.setup();
    expect(within(await issueCard()).getByText(WRONG)).toBeInTheDocument();
    expect(screen.queryByText('The date cannot be in the future.')).toBeNull();
    await u.click(within(await issueCard()).getByRole('link', { name: 'Edit and retry' }));
    await screen.findByText(/Returnable from this issue/);
    await u.click(screen.getByRole('button', { name: 'Save and retry' }));
    expect(await screen.findByRole('link', { name: WRONG })).toHaveAttribute('href', '#movement-date');
    expect(await listMine('u')).toEqual([]);
  });

  it('a refused place the company hides since is shown, to be put right; in Arabic too (D-246)', async () => {
    const data = referenceData();
    await seedReference({ ...data, company: { ...data.company, hiddenIssueFields: ['block', 'floor'] } });
    await seedIssue({ code: 'TAG_NOT_IN_PROJECT_LIST', details: { field: 'block', value: 'Block Z' } }, { qty: '3', block: 'Block Z' });
    await setLocale('ar');
    await openOffline();
    const u = userEvent.setup();
    await u.click(within(await issueCard()).getByRole('link', { name: 'تعديل وإعادة المحاولة' }));
    const block = await screen.findByLabelText('المبنى');
    expect(screen.queryByLabelText('الدور')).toBeNull();
    const reason = 'هذه القيمة ليست في قائمة المشروع. اختر قيمة من القائمة.';
    expect(block).toHaveAccessibleDescription(reason);
    const link = screen.getByRole('link', { name: new RegExp(reason) });
    await u.click(link);
    expect(block).toHaveFocus();
  });

  it('Edit and retry of a PRICE_NOT_ALLOWED receipt hides the price and re-queues none, though the cached project still allows prices (O3, D-106)', async () => {
    // A stale snapshot: the project allowed storekeeper prices when it was cached; the server has since refused the price.
    await seedReference(referenceData({ projects: [{ id: P1, name: 'Westlands', status: 'ACTIVE', storekeeperCanEnterPrices: true, requireApprovalOverPlan: false }] }));
    await seedIssue({ code: 'PRICE_NOT_ALLOWED', details: { projectId: P1 } }, { unitPrice: '800' }, 'RECEIPT');
    await openOffline();
    const u = userEvent.setup();
    await u.click(within(await issueCard()).getByRole('link', { name: 'Edit and retry' }));
    expect(await screen.findByLabelText(/^Quantity/)).toHaveValue('8');
    expect(screen.getByRole('radio', { name: 'Receipt' })).toBeChecked();
    expect(screen.queryByLabelText(/^Unit price/)).not.toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Save and retry' }));
    expect(await screen.findByText('Queued again. It will sync as soon as it can.')).toBeInTheDocument();
    const [queued] = await listMine('u');
    expect(queued!.type).toBe('RECEIPT');
    expect(queued!.payload).toMatchObject({ projectId: P1, itemId: I1, qty: '8', occurredAt: AT });
    expect(queued!.payload).not.toHaveProperty('unitPrice');
  });

  it('with nothing queued and no issues, each empty list says what it means', async () => {
    openOnline();
    // The issues list is read after the queue, so both empty states are there only once it answers.
    await waitFor(() => expect(screen.getAllByTestId('empty-state')).toHaveLength(2));
    const empties = screen.getAllByTestId('empty-state');
    expect(empties[0]).toHaveTextContent('Nothing is waiting to sync.');
    expect(empties[0]).toHaveTextContent('Everything recorded on this phone has reached the server.');
    expect(empties[1]).toHaveTextContent('No sync issues.');
    expect(empties[1]).toHaveTextContent('If the server turns down something recorded offline, it appears here for you to fix.');
  });

  it('Edit and retry never takes on the block, floor or element remembered from this user\'s last issue (M12 Task 8)', async () => {
    // Remembered tags fill a new entry only: a retried command is the refused entry, and must not gain tags it never had.
    movementTags.write('u', P1, { block: 'Block A', floor: '3', element: 'Slab' });
    await seedReference();
    await seedIssue();
    await openOffline();
    const u = userEvent.setup();
    await u.click(within(await issueCard()).getByRole('link', { name: 'Edit and retry' }));
    expect(await screen.findByLabelText(/^Quantity/)).toHaveValue('8');
    // The lists have been read (the tag fields show), so a restore would have run by now.
    await screen.findByLabelText('Floor');
    expect(screen.getByLabelText('Block')).toHaveValue('');
    expect(screen.getByLabelText('Floor')).toHaveValue('');
    expect(screen.getByLabelText('Element')).toHaveValue('');
    fireEvent.change(screen.getByLabelText(/^Quantity/), { target: { value: '3' } });
    await u.click(screen.getByRole('button', { name: 'Save and retry' }));
    expect(await screen.findByText('Queued again. It will sync as soon as it can.')).toBeInTheDocument();
    const [queued] = await listMine('u');
    expect(queued!.payload).not.toHaveProperty('block');
    expect(queued!.payload).not.toHaveProperty('floor');
    expect(queued!.payload).not.toHaveProperty('element');
  });

  it('shows the added-negative refusal (a back-dated entry would leave a later movement short) in words, not ids', async () => {
    await seedReference();
    await seedIssue({ details: { projectId: P1, itemId: I1, negativeAt: ['m-later'], addedAt: ['m-later'] } });
    await openOffline();
    const card = await issueCard();
    expect(within(card).getByText(
      `Not enough stock: recorded on ${localDate(-1)}, this entry would leave a later movement of this item short (the stock would go below zero after it).`,
    )).toBeInTheDocument();
    expect(card).not.toHaveTextContent('m-later');
  });

  it('an INSUFFICIENT_STOCK of an unknown shape falls back to the errors.json text', async () => {
    await seedReference();
    await seedIssue({ details: { something: 'else' } });
    await openOffline();
    expect(within(await issueCard()).getByText('There isn\'t enough stock for this quantity. Enter a smaller one, or check the item card.')).toBeInTheDocument();
  });

  it('Discard asks for confirmation in the page; Cancel keeps the issue, Discard removes it', async () => {
    await seedReference();
    await seedIssue();
    const confirm = vi.spyOn(window, 'confirm');
    await openOffline();
    const u = userEvent.setup();
    const card = await issueCard();

    await u.click(within(card).getByRole('button', { name: 'Discard' }));
    const dialog = await screen.findByRole('dialog', { name: 'Discard this entry?' });
    await u.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await listIssues('u')).toHaveLength(1);

    await u.click(within(card).getByRole('button', { name: 'Discard' }));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Discard' }));
    expect(await screen.findByText('No sync issues.')).toBeInTheDocument();
    expect(await listIssues('u')).toHaveLength(0);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('Retry queues the same content under a new id with the original occurredAt and removes the issue', async () => {
    await seedReference();
    await seedIssue({ code: 'SYNC_WRONG_DEVICE', details: {} });
    await openOffline();
    const u = userEvent.setup();
    const card = await issueCard();
    expect(within(card).getByText(/saved under a different device id/)).toBeInTheDocument();
    await u.click(within(card).getByRole('button', { name: 'Retry' }));
    await waitFor(async () => expect(await listIssues('u')).toHaveLength(0));
    const [queued] = await listMine('u');
    expect(queued!.id).not.toBe(ISSUE_ID);
    expect(queued!.payload).toEqual({ projectId: P1, itemId: I1, qty: '8', occurredAt: AT });
    expect(queued!.deviceId).toBe(await resolveDeviceId());
  });

  it('SYNC_STUCK says the entry was set aside after several tries, with the last error; Retry and Edit and retry are offered (Ruling F-1)', async () => {
    await seedReference();
    await seedIssue({ code: 'SYNC_STUCK', details: { lastError: { code: 'REQUEST_TOO_LARGE', status: 413 } } });
    await openOffline();
    const u = userEvent.setup();
    const card = await issueCard();
    expect(within(card).getByText(/set aside so your other entries could sync/)).toBeInTheDocument();
    expect(within(card).getByText(/too large for the server to accept/)).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Edit and retry' })).toBeInTheDocument();
    await u.click(within(card).getByRole('button', { name: 'Retry' }));
    await waitFor(async () => expect(await listIssues('u')).toHaveLength(0));
    expect((await listMine('u'))[0]!.payload).toEqual({ projectId: P1, itemId: I1, qty: '8', occurredAt: AT });
  });

  // M15 (C9, D-127): an entry set aside after a server failure says its reference, as the forms do.
  it('SYNC_STUCK after an INTERNAL failure shows the reference', async () => {
    await seedReference();
    await seedIssue({ code: 'SYNC_STUCK', details: { lastError: { code: 'INTERNAL', status: 500, requestId: '3f2a9c1e-7b4d-4e8a-9f10-2b3c4d5e6f70' } } });
    await openOffline();
    const card = await issueCard();
    expect(within(card).getByText(/Last error: Something went wrong\. Please try again\. Reference: 3f2a9c1e /)).toBeInTheDocument();
    expect(card.textContent).not.toContain('7b4d');
  });

  it('SYNC_STUCK after an INTERNAL failure stored without a requestId (pre-M15) renders without a reference', async () => {
    await seedReference();
    await seedIssue({ code: 'SYNC_STUCK', details: { lastError: { code: 'INTERNAL', status: 500 } } });
    await openOffline();
    const card = await issueCard();
    expect(within(card).getByText(/Last error: Something went wrong\. Please try again\. Retry sends it again/)).toBeInTheDocument();
    expect(card.textContent).not.toContain('Reference');
  });

  it('SYNC_STUCK with a reference in Arabic isolates the id', async () => {
    await setLocale('ar');
    await seedReference();
    await seedIssue({ code: 'SYNC_STUCK', details: { lastError: { code: 'INTERNAL', status: 500, requestId: '3f2a9c1e-7b4d-4e8a-9f10-2b3c4d5e6f70' } } });
    await openOffline();
    const card = await issueCard();
    expect(card.textContent).toContain('المرجع: ⁨3f2a9c1e⁩');
  });

  it('SYNC_ID_CONFLICT offers Discard, and Retry only behind a "may already be recorded" confirmation; no Edit and retry (Ruling F-3)', async () => {
    await seedReference();
    await seedIssue({ code: 'SYNC_ID_CONFLICT', details: {} });
    await openOffline();
    const u = userEvent.setup();
    const card = await issueCard();
    expect(within(card).getByText(/may already be recorded/)).toBeInTheDocument();
    expect(within(card).queryByRole('link', { name: 'Edit and retry' })).not.toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Discard' })).toBeInTheDocument();

    // Retry asks first; Cancel queues nothing.
    await u.click(within(card).getByRole('button', { name: 'Retry' }));
    const dialog = await screen.findByRole('dialog', { name: 'This entry may already be recorded' });
    expect(within(dialog).getByText(/Check the item card first/)).toBeInTheDocument();
    await u.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(await listMine('u')).toEqual([]);
    expect(await listIssues('u')).toHaveLength(1);

    await u.click(within(card).getByRole('button', { name: 'Retry' }));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Retry anyway' }));
    await waitFor(async () => expect(await listIssues('u')).toHaveLength(0));
    const [queued] = await listMine('u');
    expect(queued!.id).not.toBe(ISSUE_ID);
  });

  it('a hand-typed ?retry= link of a SYNC_ID_CONFLICT issue asks "may already be recorded" first; Cancel returns to /sync, Retry anyway opens the form (F-9)', async () => {
    await seedReference();
    await seedIssue({ code: 'SYNC_ID_CONFLICT', details: {} });
    await seedSnapshot('STOREKEEPER');
    render_({ '/auth/refresh': unreachable, '/sync/commands': unreachable }, `/movements/new?retry=${ISSUE_ID}`);
    const u = userEvent.setup();

    const dialog = await screen.findByRole('dialog', { name: 'This entry may already be recorded' });
    expect(within(dialog).getByText(/Check the item card first/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Quantity/)).not.toBeInTheDocument();

    await u.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('heading', { name: 'Sync' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Quantity/)).not.toBeInTheDocument();
    expect(await listIssues('u')).toHaveLength(1);
  });

  it('confirming the ?retry= link of a SYNC_ID_CONFLICT issue loads the form', async () => {
    await seedReference();
    await seedIssue({ code: 'SYNC_ID_CONFLICT', details: {} });
    await seedSnapshot('STOREKEEPER');
    render_({ '/auth/refresh': unreachable, '/sync/commands': unreachable }, `/movements/new?retry=${ISSUE_ID}`);
    const u = userEvent.setup();
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Retry anyway' }));
    expect(await screen.findByLabelText(/^Quantity/)).toHaveValue('8');
  });

  it('PLAN_APPROVAL_REQUIRED offers Request approval, disabled offline', async () => {
    await seedReference();
    await seedIssue({ code: 'PLAN_APPROVAL_REQUIRED', details: { lines: [{ planLineId: 'pl1', planned: '10', actual: '9', requested: '8' }] } });
    await openOffline();
    const card = await issueCard();
    expect(within(card).getByText('This issue exceeds the plan and needs manager approval.')).toBeInTheDocument();
    expect(within(card).getByText('Planned 10, issued so far 9, this issue 8')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Request approval' })).toBeDisabled();
    expect(within(card).getByText('Requesting approval needs a connection.')).toBeInTheDocument();
  });

  it('online, Request approval files the ISSUE edit request with the refused payload and removes the issue', async () => {
    await seedIssue({ code: 'PLAN_APPROVAL_REQUIRED', details: { lines: [] } });
    const mock = openOnline({ '/edit-requests': reply(201, { id: 'er1', status: 'PENDING' }) });
    const u = userEvent.setup();
    const card = await issueCard();
    const button = within(card).getByRole('button', { name: 'Request approval' });
    await waitFor(() => expect(button).toBeEnabled());
    await u.click(button);
    expect(within(card).getByText('Enter a reason of at least 3 characters.')).toBeInTheDocument();
    await u.type(within(card).getByLabelText('Why is this issue needed beyond the plan?'), 'Slab pour moved up');
    await u.click(button);
    expect(await screen.findByText('No sync issues.')).toBeInTheDocument();
    expect(bodyOf(callsTo(mock, '/edit-requests')[0])).toEqual({
      kind: 'ISSUE', reason: 'Slab pour moved up', proposed: { projectId: P1, itemId: I1, qty: '8', occurredAt: AT },
    });
  });

  it('BACKDATE_NOT_ALLOWED says a stores manager must record it and copies a plain-text summary', async () => {
    await seedReference();
    await seedIssue({ code: 'BACKDATE_NOT_ALLOWED', details: {} });
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await openOffline();
    const card = await issueCard();
    expect(within(card).getByText(/A stores manager must record it/)).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Request approval' })).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: 'Copy details' }));
    expect(await within(card).findByText('Details copied. Send them to a stores manager.')).toBeInTheDocument();
    const text = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(text).toContain('Type: Issue');
    expect(text).toContain('Item: CEM-01 Cement');
    expect(text).toContain(`Quantity: ${qu('8', 'bag')}`);
    expect(text).toContain(`Date: ${localDate(-1)}`);
    expect(text).toContain('Project: Westlands');
    expect(text).toContain('Refused because: By the time it synced');
  });

  it('Copy details without a clipboard shows the summary to copy by hand', async () => {
    await seedReference();
    await seedIssue({ code: 'BACKDATE_NOT_ALLOWED', details: {} }, { returnReason: 'DAMAGED' }, 'RETURN_TO_SUPPLIER');
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    await openOffline();
    const card = await issueCard();
    fireEvent.click(within(card).getByRole('button', { name: 'Copy details' }));
    const box = await within(card).findByLabelText('Copy these details and send them to a stores manager:');
    expect((box as HTMLTextAreaElement).value).toContain('Type: Return to supplier');
    expect((box as HTMLTextAreaElement).value).toContain('Entry reason:');
  });

  it('lists pending entries, other users waiting to sign in, the storage notice, and the back-date warning', async () => {
    await seedReference();
    const device = await resolveDeviceId();
    await enqueueCommand({ type: 'ISSUE', payload: { projectId: P1, itemId: I1, qty: '2', occurredAt: `${localDate(-7)}T09:00:00.000Z` }, userId: 'u', userName: 'Saif', deviceId: device });
    await enqueueCommand({ type: 'RECEIPT', payload: { projectId: P1, itemId: I1, qty: '1', occurredAt: AT }, userId: 'u2', userName: 'Ali', deviceId: device });
    await db.session.put({ key: 'storagePersisted', value: false });
    await openOffline();
    expect(await screen.findByText((_c, el) => el?.tagName === 'P' && el.textContent === '1 entry waiting for Ali to sign in')).toBeInTheDocument();
    expect(await screen.findByTestId('storage-notice')).toHaveTextContent(/may clear entries/);
    const pending = screen.getByRole('region', { name: 'Waiting to sync' });
    expect(within(pending).getByText('This may be refused when it syncs; a stores manager can record it.')).toBeInTheDocument();
    expect(within(pending).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByText('No sync issues.')).toBeInTheDocument();
  });

  it('shows a whole-batch refusal of the last sync (a transient one: a lasting 4xx sets the entry aside, Ruling F-1)', async () => {
    await enqueueCommand({ type: 'ISSUE', payload: { projectId: P1, itemId: I1, qty: '2', occurredAt: AT }, userId: 'u', userName: 'Saif', deviceId: await resolveDeviceId() });
    openOnline({ '/sync/commands': reply(429, { code: 'RATE_LIMITED' }) });
    expect(await screen.findByText(/The last sync was refused: /)).toBeInTheDocument();
    expect(await listMine('u')).toHaveLength(1);
  });

  it('Arabic renders RTL with Western digits', async () => {
    await setLocale('ar');
    await seedReference();
    await seedIssue();
    await openOffline();
    const card = await issueCard();
    expect(document.documentElement.dir).toBe('rtl');
    expect(within(card).getByText(`الكمية غير كافية: المتاح ${quN('5', 'bag')}، والمطلوب ${quN('8', 'bag')}.`)).toBeInTheDocument();
    expect(card.textContent).toContain('أسمنت');
    // Code and name apart, and the quantity in its unit's own direction, so none turns an Arabic word around (M30).
    const [code, name, quantity] = card.querySelectorAll('bdi');
    expect(code!.textContent).toMatch(/^[\x20-\x7e]+$/);
    expect(name).toHaveTextContent('أسمنت');
    expect(name!.textContent).not.toContain(code!.textContent!);
    expect(quantity).toHaveTextContent(quN('8', 'bag'));
    expect(quantity).not.toHaveAttribute('dir');
    expect(document.body.textContent).not.toMatch(/[٠-٩۰-۹]/);
  });

  it('a transfer receipt names both projects as "Karen to Westlands", each isolated, and copies the same words (checklist 06)', async () => {
    await seedReference();
    await seedIssue({ code: 'BACKDATE_NOT_ALLOWED', details: {} }, { transferId: T1 }, 'TRANSFER_RECEIVE');
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await openOffline();
    const card = await issueCard();
    expect(card.textContent).toContain('Project: Karen to Westlands');
    expect(card.textContent).not.toContain('\u2192');
    const isolated = [...card.querySelectorAll('bdi')].map((b) => b.textContent);
    expect(isolated).toEqual(expect.arrayContaining(['Karen', 'Westlands']));
    fireEvent.click(within(card).getByRole('button', { name: 'Copy details' }));
    await within(card).findByText('Details copied. Send them to a stores manager.');
    expect((writeText.mock.calls[0] as unknown as [string])[0]).toContain('Project: Karen to Westlands');
  });

  it('a transfer receipt in Arabic reads «من Karen إلى Westlands»', async () => {
    await setLocale('ar');
    await seedReference();
    await seedIssue({ code: 'BACKDATE_NOT_ALLOWED', details: {} }, { transferId: T1 }, 'TRANSFER_RECEIVE');
    await openOffline();
    const card = await issueCard();
    expect(card.textContent).toContain('المشروع: من Karen إلى Westlands');
  });

  // ---- fix round 1 ----------------------------------------------------------------------------

  it('Edit and retry keeps the user\u2019s edits when the connection changes (the form is loaded once per issue)', async () => {
    await seedReference();
    await seedIssue();
    openOnline(ENTRY_READS, `/movements/new?retry=${ISSUE_ID}`);
    expect(await screen.findByLabelText(/^Quantity/)).toHaveValue('8');
    fireEvent.change(screen.getByLabelText(/^Quantity/), { target: { value: '3' } });

    const onLine = vi.spyOn(navigator, 'onLine', 'get');
    onLine.mockReturnValue(false);
    act(() => { window.dispatchEvent(new Event('offline')); });
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screen.getByLabelText(/^Quantity/)).toHaveValue('3');

    onLine.mockReturnValue(true);
    act(() => { window.dispatchEvent(new Event('online')); });
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screen.getByLabelText(/^Quantity/)).toHaveValue('3');
  });

  it('a double tap on Retry queues once; while it is in flight, Discard and Edit and retry are disabled', async () => {
    await seedReference();
    await seedIssue();
    await openOffline();
    const card = await issueCard();
    const retry = within(card).getByRole('button', { name: 'Retry' });
    fireEvent.click(retry);
    fireEvent.click(retry);
    expect(within(card).getByRole('button', { name: 'Discard' })).toBeDisabled();
    expect(within(card).queryByRole('link', { name: 'Edit and retry' })).not.toBeInTheDocument();
    await waitFor(async () => expect(await listIssues('u')).toHaveLength(0));
    expect(await listMine('u')).toHaveLength(1);
  });

  it('discardIssue removes only the given user\u2019s issue', async () => {
    await seedIssue();
    await discardIssue(ISSUE_ID, 'someone-else');
    expect(await listIssues('u')).toHaveLength(1);
    await discardIssue(ISSUE_ID, 'u');
    expect(await listIssues('u')).toHaveLength(0);
  });

  it('Copy details carries the issue tags and price; the card shows the entry reason', async () => {
    await seedReference();
    await seedIssue(
      { code: 'BACKDATE_NOT_ALLOWED', details: {} },
      { block: 'Block A', floor: 'F2', apartment: '2B', element: 'Slab', supervisor: 'Omar' },
    );
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await openOffline();
    const card = await issueCard();
    fireEvent.click(within(card).getByRole('button', { name: 'Copy details' }));
    await within(card).findByText('Details copied. Send them to a stores manager.');
    const text = (writeText.mock.calls[0] as unknown as [string])[0];
    for (const line of ['Block: Block A', 'Floor: F2', 'Apartment: 2B', 'Element: Slab', 'Supervisor: Omar']) expect(text).toContain(line);
  });

  it('Copy details carries an adjustment\u2019s direction and cost, and a receipt\u2019s price and expiry', async () => {
    await seedReference();
    await seedIssue({ code: 'BACKDATE_NOT_ALLOWED', details: {} }, { direction: 'IN', unitCost: '12.5', reason: 'Count found more' }, 'ADJUSTMENT');
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    await openOffline();
    const card = await issueCard();
    expect(within(card).getByText('Count found more')).toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: 'Copy details' }));
    const box = (await within(card).findByLabelText('Copy these details and send them to a stores manager:')) as HTMLTextAreaElement;
    expect(box.value).toContain('Direction: In (adds stock)');
    expect(box.value).toContain('Unit cost (KES): 12.5');
    expect(box.value).toContain('Entry reason: Count found more');
  });

  it('Copy details carries a receipt’s price and expiry', async () => {
    await seedReference();
    await seedIssue({ code: 'BACKDATE_NOT_ALLOWED', details: {} }, { unitPrice: '40', expiryDate: '2027-03-01' }, 'RECEIPT');
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    await openOffline();
    const card = await issueCard();
    fireEvent.click(within(card).getByRole('button', { name: 'Copy details' }));
    const box = (await within(card).findByLabelText('Copy these details and send them to a stores manager:')) as HTMLTextAreaElement;
    expect(box.value).toContain('Unit price (KES): 40');
    expect(box.value).toContain('Expiry date: 2027-03-01');
  });

  it('Edit and retry of a return whose source the list no longer holds shows it, and it can be cleared', async () => {
    await seedReference();
    const GONE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    await seedIssue({ code: 'RETURN_EXCEEDS_ISSUED', details: {} }, { qty: '2', returnReason: 'EXCESS', sourceMovementId: GONE }, 'RETURN_FROM_SITE');
    await seedSnapshot('STOREKEEPER');
    render_({ '/auth/refresh': unreachable, '/sync/commands': unreachable }, `/movements/new?retry=${ISSUE_ID}`);
    const source = await screen.findByLabelText('Returning from');
    expect(source).toHaveValue(GONE);
    expect(within(source).getByRole('option', { name: 'Original issue (not in the current list)' })).toBeInTheDocument();
    fireEvent.change(source, { target: { value: '' } });
    expect(source).toHaveValue('');
    expect(within(source).queryByRole('option', { name: 'Original issue (not in the current list)' })).not.toBeInTheDocument();
  });
});

describe('Edit and retry across issues (round 2)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const B_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  let go: NavigateFunction = () => undefined;
  function Nav() {
    go = useNavigate();
    return null;
  }

  async function openAt(at: string) {
    await seedSnapshot('STOREKEEPER');
    stubApi({ '/auth/refresh': unreachable, '/sync/commands': unreachable });
    render(
      <AuthProvider>
        <OfflineProvider>
          <MemoryRouter initialEntries={[at]}>
            <Nav />
            <Routes><Route path="/movements/new" element={<MovementEntry />} /></Routes>
          </MemoryRouter>
        </OfflineProvider>
      </AuthProvider>,
    );
  }

  it('going from ?retry=A to ?retry=B shows B\u2019s values', async () => {
    await seedReference();
    await seedIssue();
    const command = { id: B_ID, type: 'ISSUE', payload: { projectId: P1, itemId: I1, qty: '6', occurredAt: AT }, createdAt: new Date().toISOString(), userId: 'u', userName: 'Saif', deviceId: await resolveDeviceId() };
    await db.issues.put({ id: B_ID, command, userId: 'u', code: 'INSUFFICIENT_STOCK', details: {}, createdAt: new Date().toISOString() });
    await openAt(`/movements/new?retry=${ISSUE_ID}`);
    expect(await screen.findByLabelText(/^Quantity/)).toHaveValue('8');
    fireEvent.change(screen.getByLabelText(/^Quantity/), { target: { value: '1' } });
    act(() => { void go(`/movements/new?retry=${B_ID}`); });
    await waitFor(() => expect(screen.getByLabelText(/^Quantity/)).toHaveValue('6'));
  });

  it('going from ?retry=A to a missing B shows no form, only the alert, and leaves A untouched', async () => {
    await seedReference();
    await seedIssue();
    await openAt(`/movements/new?retry=${ISSUE_ID}`);
    expect(await screen.findByLabelText(/^Quantity/)).toHaveValue('8');
    act(() => { void go('/movements/new?retry=missing-issue'); });
    expect(await screen.findByText('This sync issue is no longer on this phone, or its entry cannot be edited here.')).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Quantity/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save and retry' })).not.toBeInTheDocument();
    expect(await listIssues('u')).toHaveLength(1);
    expect(await listMine('u')).toHaveLength(0);
  });
});

describe('SyncIssues: honest status (M13 Task 5)', () => {
  // The device zone is UTC; the company is in Nairobi (UTC+3 all year): only the company zone gives its hour.
  pinProcessTimeZone('UTC');
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, 'storage');
  });

  const HOUR = 60 * 60 * 1000;
  /** The instant as a Nairobi wall clock, worked out by hand (UTC plus three hours) rather than read in a zone. */
  const nairobiClock = (ms: number) =>
    new Intl.DateTimeFormat('en-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(ms + 3 * HOUR);
  const stubEstimate = (estimate: (() => Promise<StorageEstimate>) | undefined) => {
    Object.defineProperty(navigator, 'storage', { configurable: true, value: estimate ? { estimate } : {} });
  };

  it('shows when the reference data was last refreshed, in the company zone', async () => {
    const fetchedAt = Date.now() - 2 * HOUR - 5 * 60 * 1000;
    await seedReference(referenceData(), fetchedAt);
    await openOffline();
    const line = await screen.findByTestId('last-refreshed');
    expect(line).toHaveTextContent('2 hours ago');
    expect(line).toHaveTextContent(nairobiClock(fetchedAt));
    // The device's own zone (UTC here) is never shown.
    const deviceClock = new Intl.DateTimeFormat('en-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(fetchedAt);
    expect(line.textContent).not.toContain(deviceClock);
  });

  it('says last refreshed with Western digits in Arabic', async () => {
    await setLocale('ar');
    await seedReference(referenceData(), Date.now() - 5 * HOUR - 60_000);
    await openOffline();
    const line = await screen.findByTestId('last-refreshed');
    expect(line.textContent).toMatch(/5/);
    expect(line.textContent).not.toMatch(/[٠-٩۰-۹]/);
  });

  it('shows no last-refreshed time while the cache is marked stale', async () => {
    await seedReference(referenceData(), null);
    await openOffline();
    await screen.findByText('Nothing is waiting to sync.');
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByTestId('last-refreshed')).toBeNull();
  });

  it('warns when storage use is over 80% of quota', async () => {
    stubEstimate(async () => ({ usage: 850, quota: 1000 }));
    await seedReference();
    await openOffline();
    expect(await screen.findByTestId('quota-warning')).toHaveTextContent('Storage on this phone is 85% full.');
  });

  it('is silent about storage at 80% of quota or under', async () => {
    stubEstimate(async () => ({ usage: 800, quota: 1000 }));
    await seedReference();
    await openOffline();
    await screen.findByText('Nothing is waiting to sync.');
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByTestId('quota-warning')).toBeNull();
  });

  it('is silent about storage when estimate is missing', async () => {
    stubEstimate(undefined);
    await seedReference();
    await openOffline();
    await screen.findByText('Nothing is waiting to sync.');
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByTestId('quota-warning')).toBeNull();
  });

  it('warns when the oldest pending entry is over 24 hours old, and is silent at 23 hours', async () => {
    await seedReference();
    const device = await resolveDeviceId();
    const queue = (id: string, hours: number) => db.outbox.put({
      id, type: 'ISSUE', payload: { projectId: P1, itemId: I1, qty: '1', occurredAt: AT },
      createdAt: new Date(Date.now() - hours * HOUR).toISOString(), userId: 'u', userName: 'Saif', deviceId: device,
    });
    await queue('aaaaaaaa-0000-4000-8000-000000000023', 23);
    await openOffline();
    await waitFor(() => expect(screen.getByRole('region', { name: 'Waiting to sync' }).querySelectorAll('li')).toHaveLength(1));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByTestId('unsynced-age')).toBeNull();

    await queue('aaaaaaaa-0000-4000-8000-000000000025', 25);
    act(() => { notifyOutboxChange(); });
    expect(await screen.findByTestId('unsynced-age')).toHaveTextContent(/waited more than 24 hours/);
  });
});

describe('prefillFromCommand (Edit and retry, fix round 1)', () => {
  const base = { projectId: P1, itemId: I1, qty: '4', occurredAt: AT };
  const cases: [string, Record<string, unknown>, Record<string, unknown>][] = [
    ['RECEIPT', { unitPrice: '40', expiryDate: '2027-03-01', customFields: { gate: 'South' } },
      { unitPrice: '40', expiryDate: '2027-03-01', customFields: { gate: 'South' } }],
    ['ISSUE', { block: 'A', floor: '2', apartment: '2B', element: 'Slab', supervisor: 'Omar', customFields: { gate: 'North' } },
      { block: 'A', floor: '2', apartment: '2B', element: 'Slab', supervisor: 'Omar', customFields: { gate: 'North' } }],
    ['RETURN_FROM_SITE', { returnReason: 'OTHER', returnNote: 'Wrong size', sourceMovementId: 'src-1' },
      { returnReason: 'OTHER', returnNote: 'Wrong size', sourceMovementId: 'src-1' }],
    ['RETURN_TO_SUPPLIER', { returnReason: 'DAMAGED' }, { returnReason: 'DAMAGED', sourceMovementId: undefined }],
    ['ADJUSTMENT', { direction: 'OUT', reason: 'Count short' }, { direction: 'OUT', reason: 'Count short', unitCost: null }],
    ['OPENING_BALANCE', { unitCost: '12.5' }, { unitCost: '12.5', direction: 'IN' }],
  ];
  it.each(cases)('%s', (type, payload, expected) => {
    const prefill = prefillFromCommand('iss', type, { ...base, ...payload });
    expect(prefill).toMatchObject({ id: 'iss', type, projectId: P1, itemId: I1, qty: '4', occurredAt: AT, ...expected });
  });
});

/** M22 Task 5 fix round 1: the leave guard on Edit and retry, in the app's shape (a catch-all data route over useRoutes). */
describe('Edit and retry leave guard (M22 Task 5)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  function Screens() {
    return useRoutes([
      { path: '/sync', element: <SyncIssues /> },
      { path: '/movements/new', element: <MovementEntry /> },
    ]);
  }

  async function openRetry() {
    await seedReference();
    await seedIssue();
    await seedSnapshot('STOREKEEPER');
    stubApi({ '/auth/refresh': unreachable, '/sync/commands': unreachable });
    const router = createMemoryRouter([{ path: '*', element: <Screens /> }], { initialEntries: [`/movements/new?retry=${ISSUE_ID}`] });
    render(<AuthProvider><OfflineProvider><RouterProvider router={router} /></OfflineProvider></AuthProvider>);
    expect(await screen.findByLabelText('Date')).toHaveValue(localDate(-1));
    return router;
  }
  const recordLink = () => screen.getAllByRole('link', { name: 'Record movement' })[0]!;

  it('asks when only the date was changed, even for a link to the same path without ?retry', async () => {
    const router = await openRetry();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: localDate(-2) } });
    await userEvent.click(recordLink());
    expect(await screen.findByRole('dialog', { name: 'Leave this page?' })).toBeInTheDocument();
    expect(router.state.location.search).toBe(`?retry=${ISSUE_ID}`);
    expect(screen.getByLabelText('Date')).toHaveValue(localDate(-2));
  });

  it('control: untouched, the same link opens a new entry without asking', async () => {
    const router = await openRetry();
    await userEvent.click(recordLink());
    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('names an item the phone no longer holds, as it read when the entry was made (D-218)', async () => {
    const gone = '99999999-9999-4999-8999-999999999999';
    await seedReference();
    await enqueueCommand({
      type: 'ISSUE', payload: { projectId: P1, itemId: gone, qty: '2', occurredAt: AT }, userId: 'u', userName: 'Saif', deviceId: 'd',
      item: { code: 'OLD-9', nameEn: 'Old stock', nameAr: null, unit: 'pcs' },
    });
    await openOffline();
    expect(await screen.findByText('Old stock')).toBeInTheDocument();
    expect(screen.queryByText('Item not saved on this phone')).not.toBeInTheDocument();
  });
});
