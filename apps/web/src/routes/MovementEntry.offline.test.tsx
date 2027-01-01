import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, PING_CONFIRM_MS } from '../auth/AuthProvider';
import { recentItems } from '../components/recentItems';
import { initI18n, setLocale } from '../i18n';
import { OfflineProvider } from '../offline/OfflineProvider';
import { db } from '../offline/db';
import { enqueueCommand, listMine } from '../offline/outbox';
import { readReference } from '../offline/reference';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import {
  GATEWAY_CASES, I1, ISSUE_1, P1, localDate, referenceData, seedReference, seedSnapshot, sessionReply, unreachable,
} from '../test/offlineFixtures';
import { MovementEntry } from './MovementEntry';
import { qu } from '../test/qtyUnit';

const created = reply(201, { id: 'm1', type: 'ISSUE', projectId: P1, itemId: I1, qty: '4', pricePending: false });

const CORRECT_AT = { pathname: '/movements/m1/correct', state: { movement: { id: 'm1', type: 'RECEIPT', projectId: P1, itemId: I1, qty: '8', unitPrice: null, unitCost: null, direction: 'IN', occurredAt: '2026-11-05T09:00:00.000Z' } } };

function render_(handlers: Parameters<typeof stubApi>[0], at: string | typeof CORRECT_AT = '/movements/new') {
  const mock = stubApi(handlers);
  render(
    <AuthProvider>
      <OfflineProvider>
        <MemoryRouter initialEntries={[at]}>
          <Routes>
            <Route path="/movements/new" element={<MovementEntry />} />
            <Route path="/movements/:id/correct" element={<MovementEntry mode="correct" />} />
          </Routes>
        </MemoryRouter>
      </OfflineProvider>
    </AuthProvider>,
  );
  return mock;
}

/** Offline mode: the boot refresh cannot reach the server and this device has a snapshot. */
async function openOffline(role = 'STOREKEEPER', handlers: Parameters<typeof stubApi>[0] = {}) {
  await seedSnapshot(role);
  return render_({ '/auth/refresh': unreachable, '/sync/commands': unreachable, ...handlers });
}

/** Online with a session; every read the screen makes answers. */
function openOnline(handlers: Parameters<typeof stubApi>[0] = {}, at?: typeof CORRECT_AT) {
  return render_({
    '/auth/refresh': sessionReply('STOREKEEPER'),
    '/sync/reference': reply(200, referenceData()),
    '/sync/commands': reply(200, { results: [] }),
    '/projects': reply(200, { projects: [{ id: P1, name: 'Westlands', status: 'ACTIVE', extraSeats: 0, storekeeperCanEnterPrices: false, requireApprovalOverPlan: false, createdAt: '', updatedAt: '' }] }),
    '/me': reply(200, { company: { backdateLimitDays: 7 } }),
    '/company': reply(200, { hiddenIssueFields: [] }),
    '/custom-fields?entity=MOVEMENT': reply(200, []),
    [`/projects/${P1}/lists`]: reply(200, { BLOCK: [], FLOOR: [], ELEMENT: [] }),
    '/catalog/items?q=ce': reply(200, { items: [{ id: I1, code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', categoryId: 'c', unit: 'bag', minQty: null, tracksExpiry: false, dimensions: null, pcsPerBox: null, m2PerBox: null, imageUrl: null, notes: null, customFields: null, active: true, createdAt: '', updatedAt: '' }], nextCursor: null }),
    [`/stock/balance?itemId=${I1}&projectId=${P1}`]: reply(200, { qty: '5', avgCost: '10', value: '0', provisional: false }),
    [`/catalog/items/${I1}`]: reply(200, { id: I1, code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', categoryId: 'c', unit: 'bag', minQty: null, tracksExpiry: false, dimensions: null, pcsPerBox: null, m2PerBox: null, imageUrl: null, notes: null, customFields: null, active: true, createdAt: '', updatedAt: '' }),
    ...handlers,
  }, at);
}

async function pick(u: ReturnType<typeof userEvent.setup>, term: string) {
  await u.type(await screen.findByRole('combobox', { name: 'Find an item' }), term);
  await u.click(await screen.findByRole('option', { name: /CEM-01/ }));
}
const setQty = (value: string) => fireEvent.change(screen.getByLabelText(/^Quantity/), { target: { value } });
const submit = (u: ReturnType<typeof userEvent.setup>) => u.click(screen.getByRole('button', { name: 'Record movement' }));
const posts = (mock: ReturnType<typeof stubApi>, path: string) => callsTo(mock, path).filter(([, init]) => init?.method === 'POST');

/**
 * Fix round 1: from now on every request fails as if the server were gone, while the stub still records it (so
 * `posts` and `callsTo` keep counting). Any answer from the API would rightly call off the move to offline mode.
 */
function serverGoesAway() {
  const recorded = globalThis.fetch;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    await recorded(url, init).catch(() => undefined);
    throw new TypeError('Failed to fetch');
  });
}
const QUEUED = 'Saved on this phone — will sync when online';

describe('MovementEntry offline (D-046, Task 5)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('offline, the price label takes the currency from the cached reference (the snapshot predates the setting)', async () => {
    await setLocale('ar');
    await seedReference(referenceData({ company: { name: 'X', timezone: 'Asia/Riyadh', currency: 'EGP', backdateLimitDays: 7, hiddenIssueFields: [] } }));
    await openOffline('STORES_MANAGER');
    expect(await screen.findByLabelText('سعر الوحدة (جنيه)')).toBeInTheDocument();
  });

  it('renders from the cache, finds items by code and by Arabic name, and queues an issue whose payload is the online body', async () => {
    await seedReference();
    const mock = await openOffline();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('radio', { name: 'Issue' }));
    expect(screen.getByLabelText('Project')).toHaveValue(P1);

    // An Arabic spelling without the hamza still finds it.
    await u.type(await screen.findByRole('combobox', { name: 'Find an item' }), 'اسمنت');
    expect(await screen.findByRole('option', { name: /CEM-01/ })).toBeInTheDocument();
    await u.clear(screen.getByRole('combobox', { name: 'Find an item' }));
    await pick(u, 'cem');
    expect(await screen.findByText((_c, el) => el?.tagName === 'P' && el.textContent === `Available: ${qu('5', 'bag')}`)).toBeInTheDocument();

    // The project's cached list and the cached custom field are offered.
    await u.selectOptions(await screen.findByLabelText('Block'), 'Block A');
    await u.type(screen.getByLabelText('Gate'), 'South');
    setQty('4');
    await submit(u);

    expect(await screen.findByText(QUEUED)).toBeInTheDocument();
    const [command] = await listMine('u');
    expect(command).toMatchObject({ type: 'ISSUE', userId: 'u' });
    expect(command!.payload).toEqual({
      projectId: P1, itemId: I1, qty: '4', occurredAt: expect.any(String), block: 'Block A', customFields: { gate: 'South' },
    });
    expect(command!.payload).not.toHaveProperty('clientCommandId');
    expect(posts(mock, '/movements/issue')).toHaveLength(0);
    // Ready for the next entry.
    expect(screen.getByLabelText(/^Quantity/)).toHaveValue('');
    // A queued entry counts as used: the item heads this user's recent items in the project.
    expect(recentItems.read('u', P1).map((r) => r.id)).toEqual([I1]);
  });

  it('asks for a required custom field before the entry waits on the phone (D-245)', async () => {
    const data = referenceData();
    await seedReference({ ...data, customFields: data.customFields.map((d) => ({ ...d, required: true })) });
    await openOffline();
    const u = userEvent.setup();
    await pick(u, 'cem');
    setQty('4');
    await submit(u);
    expect(await screen.findByRole('link', { name: 'Gate: This field is required.' })).toHaveAttribute('href', '#custom-gate');
    expect(await listMine('u')).toEqual([]);
    await u.type(screen.getByLabelText('Gate'), 'North');
    await submit(u);
    expect(await screen.findByText(QUEUED)).toBeInTheDocument();
    expect((await listMine('u'))[0]!.payload).toMatchObject({ customFields: { gate: 'North' } });
  });

  it('refuses an over-issue against a fresh cache with the online message, and queues nothing', async () => {
    await seedReference();
    await openOffline();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('radio', { name: 'Issue' }));
    await pick(u, 'cem');
    setQty('8');
    await submit(u);
    expect(await screen.findByText('There isn\'t enough stock for this quantity. Enter a smaller one, or check the item card.')).toBeInTheDocument();
    expect(screen.getByText((_c, el) => el?.tagName === 'P' && (el.textContent ?? '').includes(`more than the ${qu('5', 'bag')} available`))).toBeInTheDocument();
    expect(await listMine('u')).toHaveLength(0);
    expect(screen.queryByText(QUEUED)).not.toBeInTheDocument();
  });

  it('counts the queue in the early check: a second issue that would overdraw is refused', async () => {
    await seedReference();
    await enqueueCommand({ type: 'ISSUE', payload: { projectId: P1, itemId: I1, qty: '4', occurredAt: new Date().toISOString() }, userId: 'u', userName: 'Saif', deviceId: 'd' });
    await openOffline();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('radio', { name: 'Issue' }));
    await pick(u, 'cem');
    expect(await screen.findByText((_c, el) => el?.tagName === 'P' && el.textContent === `Available: ${qu('1', 'bag')}`)).toBeInTheDocument();
    setQty('2');
    await submit(u);
    expect(await screen.findByText('There isn\'t enough stock for this quantity. Enter a smaller one, or check the item card.')).toBeInTheDocument();
    expect(await listMine('u')).toHaveLength(1);
  });

  it('a stale cache only warns: the over-issue is queued with "balance may be out of date"', async () => {
    await seedReference(referenceData(), Date.now() - 2 * 60 * 60 * 1000);
    await openOffline();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('radio', { name: 'Issue' }));
    await pick(u, 'cem');
    setQty('8');
    await submit(u);
    expect(await screen.findByText(QUEUED)).toBeInTheDocument();
    expect(screen.getByText('Balance may be out of date — it will be checked when it syncs.')).toBeInTheDocument();
    expect(await listMine('u')).toHaveLength(1);
  });

  describe('B6: near the back-date limit', () => {
    const WARNING = 'This may be refused when it syncs; a stores manager can record it.';

    it('warns a storekeeper queuing an entry a day inside the limit, and still queues it', async () => {
      await seedReference();
      await openOffline();
      const u = userEvent.setup();
      await pick(u, 'cem');
      setQty('3');
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: localDate(-6) } });
      await submit(u);
      expect(await screen.findByText(QUEUED)).toBeInTheDocument();
      expect(screen.getByText(WARNING)).toBeInTheDocument();
      expect(await listMine('u')).toHaveLength(1);
    });

    it('does not warn for an entry well inside the limit', async () => {
      await seedReference();
      await openOffline();
      const u = userEvent.setup();
      await pick(u, 'cem');
      setQty('3');
      await submit(u);
      expect(await screen.findByText(QUEUED)).toBeInTheDocument();
      expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
    });

    it('does not warn a stores manager, who is not bound by the limit', async () => {
      await seedReference();
      await openOffline('STORES_MANAGER');
      const u = userEvent.setup();
      await pick(u, 'cem');
      setQty('3');
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: localDate(-7) } });
      await submit(u);
      expect(await screen.findByText(QUEUED)).toBeInTheDocument();
      expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
    });
  });

  it('a return from site offers the cached returnable issues, and no source is allowed', async () => {
    await seedReference();
    await openOffline();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('radio', { name: 'Return from site' }));
    await pick(u, 'cem');
    const source = await screen.findByLabelText('Returning from');
    await waitFor(() => expect(source.querySelectorAll('option')).toHaveLength(2));
    await u.selectOptions(source, ISSUE_1);
    setQty('2');
    await u.selectOptions(screen.getByLabelText('Reason'), 'DAMAGED');
    await submit(u);
    expect(await screen.findByText(QUEUED)).toBeInTheDocument();
    const [command] = await listMine('u');
    expect(command).toMatchObject({ type: 'RETURN_FROM_SITE', payload: { sourceMovementId: ISSUE_1, qty: '2', returnReason: 'DAMAGED' } });

    // The type, project and reason carry over; this one names no source issue.
    await pick(u, 'cem');
    expect(await screen.findByLabelText('Returning from')).toHaveValue('');
    setQty('1');
    await submit(u);
    await waitFor(async () => expect(await listMine('u')).toHaveLength(2));
    expect((await listMine('u'))[1]!.payload).not.toHaveProperty('sourceMovementId');
  });

  it('online, a double tap on Record movement posts once: the outbox read does not leave the button live', async () => {
    const mock = openOnline({ '/movements/issue': created });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('radio', { name: 'Issue' }));
    await pick(u, 'ce');
    setQty('3');
    const button = screen.getByRole('button', { name: 'Record movement' });
    // Each fireEvent is flushed on its own, so the second tap lands on whatever the first left rendered.
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByText('Movement recorded.')).toBeInTheDocument();
    expect(posts(mock, '/movements/issue')).toHaveLength(1);
  });

  describe('online', () => {
    it('refuses to replay an entry as another user: a refresh that brings back a different user sends nothing more and queues nothing (Ruling F-2)', async () => {
      // The access token has expired; meanwhile another tab signed in as Ali, so the refresh cookie is now his.
      let switched = false;
      const ali = reply(200, { accessToken: 't2', user: { id: 'u2', name: 'Ali', role: 'STOREKEEPER', locale: 'en', homeProjectId: P1 }, company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' } });
      const saif = sessionReply('STOREKEEPER');
      const mock = openOnline({
        '/auth/refresh': () => (switched ? ali : saif),
        '/movements/issue': () => {
          switched = true;
          return reply(401, { code: 'UNAUTHENTICATED' });
        },
      });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await pick(u, 'ce');
      setQty('4');
      await submit(u);

      expect(await screen.findByText(/Another account signed in on this phone/)).toBeInTheDocument();
      // One POST, refused with Saif's expired token; never replayed with Ali's.
      expect(posts(mock, '/movements/issue')).toHaveLength(1);
      expect(await listMine('u')).toHaveLength(0);
      expect(await listMine('u2')).toHaveLength(0);
      expect(screen.queryByText('Movement recorded.')).not.toBeInTheDocument();
    });

    it('the direct POST carries a client id; a NETWORK failure queues the same id with the same body (Review Focus 1)', async () => {
      const mock = openOnline({ '/movements/issue': unreachable });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await pick(u, 'ce');
      await screen.findByText((_c, el) => el?.tagName === 'P' && el.textContent === `Available: ${qu('5', 'bag')}`);
      setQty('4');
      await submit(u);

      expect(await screen.findByText(QUEUED)).toBeInTheDocument();
      const sent = bodyOf(posts(mock, '/movements/issue')[0]);
      expect(sent.clientCommandId).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
      const [command] = await listMine('u');
      const { clientCommandId, ...body } = sent;
      expect(command).toMatchObject({ id: clientCommandId, type: 'ISSUE' });
      expect(command!.payload).toEqual(body);
    });

    it('with an empty outbox a submit is a direct POST, recorded as before', async () => {
      const mock = openOnline({ '/movements/issue': created });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await pick(u, 'ce');
      setQty('4');
      await submit(u);
      expect(await screen.findByText('Movement recorded.')).toBeInTheDocument();
      expect(posts(mock, '/movements/issue')).toHaveLength(1);
      expect(await listMine('u')).toHaveLength(0);
    });

    it('T5-c: an over-issue whose POST fails with NETWORK is queued with the warning, never refused', async () => {
      const mock = openOnline({ '/movements/issue': unreachable });
      // The cache the provider fetched is fresh, and holds 5: offline this issue of 8 would be refused.
      await waitFor(async () => expect(await readReference('u')).not.toBeNull());
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await pick(u, 'ce');
      await screen.findByText((_c, el) => el?.tagName === 'P' && el.textContent === `Available: ${qu('5', 'bag')}`);
      setQty('8');
      await submit(u);
      expect(await screen.findByText(QUEUED)).toBeInTheDocument();
      expect(screen.getByText('Balance may be out of date — it will be checked when it syncs.')).toBeInTheDocument();
      expect(screen.queryByText('There isn\'t enough stock for this quantity. Enter a smaller one, or check the item card.')).not.toBeInTheDocument();
      const [command] = await listMine('u');
      expect(command!.id).toBe(bodyOf(posts(mock, '/movements/issue')[0]).clientCommandId);
    });

    // Final review I3: a proxy answering for an API that is gone, before the indicator flips, is the same doubt as
    // NETWORK. The over-issue proves the queue is the "may have landed" one (mayRefuse=false): the fresh cache holds 5.
    it.each(GATEWAY_CASES)('I3: a %s before the indicator flips queues the entry under the id the POST carried, never refused', async (_name, gateway) => {
      const mock = openOnline({ '/movements/issue': gateway });
      await waitFor(async () => expect(await readReference('u')).not.toBeNull());
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await pick(u, 'ce');
      await screen.findByText((_c, el) => el?.tagName === 'P' && el.textContent === `Available: ${qu('5', 'bag')}`);
      setQty('8');
      await submit(u);
      expect(await screen.findByText(QUEUED)).toBeInTheDocument();
      expect(screen.queryByText('Something went wrong. Please try again.')).not.toBeInTheDocument();
      expect(screen.queryByText('There isn\'t enough stock for this quantity. Enter a smaller one, or check the item card.')).not.toBeInTheDocument();
      expect(posts(mock, '/movements/issue')).toHaveLength(1);
      const sent = bodyOf(posts(mock, '/movements/issue')[0]);
      const { clientCommandId, ...body } = sent;
      const mine = await listMine('u');
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ id: clientCommandId, type: 'ISSUE' });
      expect(mine[0]!.payload).toEqual(body);
    });

    it('I3: an API answer of 500 is still shown, not queued (only the gateway statuses are the doubt)', async () => {
      const mock = openOnline({ '/movements/issue': reply(500, { code: 'INTERNAL' }) });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await pick(u, 'ce');
      setQty('4');
      await submit(u);
      expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
      expect(posts(mock, '/movements/issue')).toHaveLength(1);
      expect(await listMine('u')).toHaveLength(0);
      expect(screen.queryByText(QUEUED)).not.toBeInTheDocument();
    });

    it('a resubmit after a failed enqueue reuses the client id the first POST carried', async () => {
      const mock = openOnline({ '/movements/issue': unreachable });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await pick(u, 'ce');
      setQty('4');
      const broken = vi.spyOn(db.outbox, 'put').mockRejectedValueOnce(new Error('QuotaExceededError'));
      await submit(u);
      await waitFor(() => expect(broken).toHaveBeenCalled());
      await waitFor(() => expect(screen.getByRole('button', { name: 'Record movement' })).not.toBeDisabled());
      expect(await listMine('u')).toHaveLength(0);
      expect(screen.queryByText(QUEUED)).not.toBeInTheDocument();

      await submit(u);
      expect(await screen.findByText(QUEUED)).toBeInTheDocument();
      const [first, second] = posts(mock, '/movements/issue').map((call) => bodyOf(call).clientCommandId);
      expect(second).toBe(first);
      expect((await listMine('u'))[0]!.id).toBe(first);
    });

    it('with no server (the ping fails too), a resubmit queues under the client id the first POST carried', async () => {
      // Final review I2: the 3 s between the pings on a test clock, not a real wait. Time still flows (the store and
      // React settle on it); only the confirmation wait is jumped.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
      const mock = openOnline({ '/movements/issue': unreachable, '/sync/commands': unreachable, '/health/live': unreachable });
      const u = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await pick(u, 'ce');
      setQty('4');
      serverGoesAway();
      const broken = vi.spyOn(db.outbox, 'put').mockRejectedValueOnce(new Error('QuotaExceededError'));
      await submit(u);
      await waitFor(() => expect(broken).toHaveBeenCalled());
      // M13-h, fix round 1: two failed pings about 3 s apart put the app in offline mode before the second tap.
      await waitFor(() => expect(callsTo(mock, '/health/live').length).toBeGreaterThanOrEqual(1));
      await act(async () => { await vi.advanceTimersByTimeAsync(PING_CONFIRM_MS); });
      await waitFor(() => expect(callsTo(mock, '/health/live')).toHaveLength(2));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Record movement' })).not.toBeDisabled());
      expect(await listMine('u')).toHaveLength(0);

      await submit(u);
      expect(await screen.findByText(QUEUED)).toBeInTheDocument();
      const [first] = posts(mock, '/movements/issue').map((call) => bodyOf(call).clientCommandId);
      expect(first).toBeDefined();
      // Offline mode by the second tap: it was queued straight away, with no second POST.
      expect(posts(mock, '/movements/issue')).toHaveLength(1);
      for (const call of posts(mock, '/movements/issue')) expect(bodyOf(call).clientCommandId).toBe(first);
      const mine = await listMine('u');
      expect(mine).toHaveLength(1);
      expect(mine[0]!.id).toBe(first);
    });

    it('an edit between the two submits gives the entry a new client id', async () => {
      const mock = openOnline({ '/movements/issue': reply(422, { code: 'VALIDATION_FAILED', fields: [{ path: 'qty', code: 'too_big' }] }) });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await pick(u, 'ce');
      setQty('4');
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/issue')).toHaveLength(1));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Record movement' })).not.toBeDisabled());
      setQty('3');
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/issue')).toHaveLength(2));
      const [first, second] = posts(mock, '/movements/issue').map((call) => bodyOf(call).clientCommandId);
      expect(second).not.toBe(first);
    });

    it('Ruling T5-f: a correction is refused while entries wait to sync, with Sync now; it goes once they have synced', async () => {
      await enqueueCommand({ type: 'RECEIPT', payload: { projectId: P1, itemId: I1, qty: '10', occurredAt: new Date().toISOString() }, userId: 'u', userName: 'Saif', deviceId: 'd' });
      let syncs = 0;
      const mock = openOnline({
        '/sync/commands': (init) => {
          syncs += 1;
          if (syncs === 1) return Promise.reject(new TypeError('Failed to fetch'));
          const { commands } = JSON.parse(init.body as string) as { commands: { id: string }[] };
          return reply(200, { results: commands.map((c) => ({ id: c.id, status: 'APPLIED', resultId: 'm9' })) });
        },
        '/movements/m1/correct': reply(201, { void: {}, replacement: {} }),
      }, CORRECT_AT);
      const u = userEvent.setup();
      await screen.findByText(/CEM-01/);
      await waitFor(() => expect(syncs).toBe(1));
      await u.type(screen.getByLabelText('Reason for the change'), 'Miscounted');
      await u.click(screen.getByRole('button', { name: 'Submit correction' }));
      expect(await screen.findByText(/Sync your waiting entries first/)).toBeInTheDocument();
      expect(posts(mock, '/movements/m1/correct')).toHaveLength(0);

      await u.click(screen.getByRole('button', { name: 'Sync now' }));
      await waitFor(() => expect(screen.queryByText(/Sync your waiting entries first/)).not.toBeInTheDocument());
      expect(await listMine('u')).toHaveLength(0);
      await u.click(screen.getByRole('button', { name: 'Submit correction' }));
      await waitFor(() => expect(posts(mock, '/movements/m1/correct')).toHaveLength(1));
    });

    it('B3: while entries are queued, a submit is queued too, never posted ahead of them', async () => {
      await enqueueCommand({ type: 'RECEIPT', payload: { projectId: P1, itemId: I1, qty: '10', occurredAt: new Date().toISOString() }, userId: 'u', userName: 'Saif', deviceId: 'd' });
      const mock = openOnline({ '/movements/issue': created, '/sync/commands': unreachable });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await pick(u, 'ce');
      setQty('4');
      await submit(u);
      expect(await screen.findByText(QUEUED)).toBeInTheDocument();
      expect(posts(mock, '/movements/issue')).toHaveLength(0);
      const queued = await listMine('u');
      expect(queued.map((c) => c.type)).toEqual(['RECEIPT', 'ISSUE']);
    });
  });
});
