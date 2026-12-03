import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { resolveDeviceId } from '../auth/deviceId';
import { initI18n, setLocale } from '../i18n';
import { db, type SyncIssue } from '../offline/db';
import { OfflineProvider } from '../offline/OfflineProvider';
import { enqueueCommand, listIssues, listMine } from '../offline/outbox';
import { I1, P1, localDate, referenceData, seedReference, seedSnapshot, sessionReply, unreachable } from '../test/offlineFixtures';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { MovementEntry } from './MovementEntry';
import { SyncIssues } from './SyncIssues';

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

function openOnline(handlers: Parameters<typeof stubApi>[0] = {}) {
  return render_({
    '/auth/refresh': sessionReply('STOREKEEPER'),
    '/sync/reference': reply(200, referenceData()),
    '/sync/commands': reply(200, { results: [] }),
    ...handlers,
  });
}

const issueCard = () => screen.findByTestId('sync-issue');

describe('SyncIssues (D-046, Task 7)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('shows an INSUFFICIENT_STOCK pre-check refusal with available and requested; Edit and retry with a smaller qty queues a new id and removes the issue', async () => {
    await seedReference();
    await seedIssue();
    await openOffline();
    const u = userEvent.setup();

    const card = await issueCard();
    expect(within(card).getByText('Issue:', { exact: false })).toHaveTextContent('CEM-01 Cement');
    expect(within(card).getByText('Not enough stock: 5 bag available, 8 bag requested.')).toBeInTheDocument();
    expect(within(card).getByText('Westlands')).toBeInTheDocument();

    await u.click(within(card).getByRole('link', { name: 'Edit and retry' }));
    expect(await screen.findByRole('heading', { name: 'Edit and retry' })).toBeInTheDocument();
    // Prefilled from the refused command: type, project, item, qty and date.
    expect(await screen.findByLabelText('Quantity')).toHaveValue('8');
    expect(screen.getByLabelText('Movement type')).toHaveValue('ISSUE');
    expect(screen.getByLabelText('Project')).toHaveValue(P1);
    expect(screen.getByLabelText('Date')).toHaveValue(localDate(-1));
    expect(screen.getByText(/CEM-01/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '3' } });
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
    expect(within(await issueCard()).getByText('Not enough stock available.')).toBeInTheDocument();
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
    expect(text).toContain('Quantity: 8 bag');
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

  it('shows a whole-batch refusal of the last sync', async () => {
    await enqueueCommand({ type: 'ISSUE', payload: { projectId: P1, itemId: I1, qty: '2', occurredAt: AT }, userId: 'u', userName: 'Saif', deviceId: await resolveDeviceId() });
    openOnline({ '/sync/commands': reply(422, { code: 'SYNC_BATCH_TOO_LARGE' }) });
    expect(await screen.findByText(/The last sync was refused: Too many entries were sent at once/)).toBeInTheDocument();
  });

  it('Arabic renders RTL with Western digits', async () => {
    await setLocale('ar');
    await seedReference();
    await seedIssue();
    await openOffline();
    const card = await issueCard();
    expect(document.documentElement.dir).toBe('rtl');
    expect(within(card).getByText('الكمية غير كافية: المتاح 5 bag، والمطلوب 8 bag.')).toBeInTheDocument();
    expect(card.textContent).toContain('أسمنت');
    expect(document.body.textContent).not.toMatch(/[٠-٩۰-۹]/);
  });
});
