import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, PING_CONFIRM_MS } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { OfflineProvider } from '../offline/OfflineProvider';
import { db } from '../offline/db';
import { enqueueCommand, listMine } from '../offline/outbox';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { GATEWAY_CASES, L1, P1, T1, incoming, localDate, referenceData, seedReference, seedSnapshot, sessionReply, unreachable } from '../test/offlineFixtures';
import { TransferDetail } from './TransferDetail';
import { Transfers } from './Transfers';

function render_(handlers: Parameters<typeof stubApi>[0], at = `/transfers/${T1}`) {
  const mock = stubApi(handlers);
  const utils = render(
    <AuthProvider>
      <OfflineProvider>
        <MemoryRouter initialEntries={[at]}>
          <Routes>
            <Route path="/transfers" element={<Transfers />} />
            <Route path="/transfers/:id" element={<TransferDetail />} />
          </Routes>
        </MemoryRouter>
      </OfflineProvider>
    </AuthProvider>,
  );
  return { mock, ...utils };
}

const QUEUED = 'Saved on this phone — will sync when online';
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

describe('TransferDetail offline (D-046, Task 5)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('opens an incoming transfer from the cache and queues TRANSFER_RECEIVE with the lines', async () => {
    await seedReference();
    await seedSnapshot('STOREKEEPER');
    const { mock, unmount } = render_({ '/auth/refresh': unreachable, '/sync/commands': unreachable });
    const u = userEvent.setup();
    const qty = await screen.findByLabelText(/Cement/);
    expect(screen.getByText('DN-7')).toBeInTheDocument();
    // Cancelling needs the server.
    expect(screen.queryByRole('button', { name: 'Cancel transfer' })).not.toBeInTheDocument();
    await u.clear(qty);
    await u.type(qty, '6');
    await u.click(screen.getByRole('button', { name: 'Confirm receipt' }));

    expect(await screen.findByText(QUEUED)).toBeInTheDocument();
    const [command] = await listMine('u');
    expect(command).toMatchObject({ type: 'TRANSFER_RECEIVE' });
    expect(command!.payload).toEqual({ transferId: T1, occurredAt: expect.any(String), lines: [{ lineId: L1, receivedQty: '6' }] });
    expect(posts(mock, `/transfers/${T1}/receive`)).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Confirm receipt' })).not.toBeInTheDocument();

    // Opened again, the queued receipt is not offered a second time.
    unmount();
    render_({ '/auth/refresh': unreachable, '/sync/commands': unreachable });
    expect(await screen.findByText(QUEUED)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm receipt' })).not.toBeInTheDocument();
  });

  it('online: a receive whose POST fails with NETWORK is queued under the id it carried', async () => {
    const { mock } = render_({
      '/auth/refresh': sessionReply('STOREKEEPER'),
      '/sync/reference': reply(200, referenceData()),
      '/sync/commands': reply(200, { results: [] }),
      [`/transfers/${T1}`]: reply(200, incoming),
      [`/transfers/${T1}/receive`]: unreachable,
    });
    const u = userEvent.setup();
    await screen.findByLabelText(/Cement/);
    await u.click(screen.getByRole('button', { name: 'Confirm receipt' }));
    expect(await screen.findByText(QUEUED)).toBeInTheDocument();
    const sent = bodyOf(posts(mock, `/transfers/${T1}/receive`)[0]);
    const { clientCommandId, ...body } = sent;
    expect(clientCommandId).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
    const [command] = await listMine('u');
    expect(command).toMatchObject({ id: clientCommandId, type: 'TRANSFER_RECEIVE' });
    expect(command!.payload).toEqual({ transferId: T1, ...body });
  });

  // Final review I3: a proxy answering for an API that is gone, before the indicator flips, is the same doubt as NETWORK.
  it.each(GATEWAY_CASES)('I3 online: a receive answered %s before the indicator flips is queued under the id it carried', async (_name, gateway) => {
    const { mock } = render_({
      '/auth/refresh': sessionReply('STOREKEEPER'),
      '/sync/reference': reply(200, referenceData()),
      '/sync/commands': reply(200, { results: [] }),
      [`/transfers/${T1}`]: reply(200, incoming),
      [`/transfers/${T1}/receive`]: gateway,
    });
    const u = userEvent.setup();
    await screen.findByLabelText(/Cement/);
    await u.click(screen.getByRole('button', { name: 'Confirm receipt' }));
    expect(await screen.findByText(QUEUED)).toBeInTheDocument();
    expect(screen.queryByText('Something went wrong. Please try again.')).not.toBeInTheDocument();
    expect(posts(mock, `/transfers/${T1}/receive`)).toHaveLength(1);
    const { clientCommandId, ...body } = bodyOf(posts(mock, `/transfers/${T1}/receive`)[0]);
    const mine = await listMine('u');
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: clientCommandId, type: 'TRANSFER_RECEIVE' });
    expect(mine[0]!.payload).toEqual({ transferId: T1, ...body });
  });

  it('I3 online: a receive the API answers 500 is shown, not queued', async () => {
    const { mock } = render_({
      '/auth/refresh': sessionReply('STOREKEEPER'),
      '/sync/reference': reply(200, referenceData()),
      '/sync/commands': reply(200, { results: [] }),
      [`/transfers/${T1}`]: reply(200, incoming),
      [`/transfers/${T1}/receive`]: reply(500, { code: 'INTERNAL' }),
    });
    const u = userEvent.setup();
    await screen.findByLabelText(/Cement/);
    await u.click(screen.getByRole('button', { name: 'Confirm receipt' }));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(posts(mock, `/transfers/${T1}/receive`)).toHaveLength(1);
    expect(await listMine('u')).toHaveLength(0);
  });

  it('online: a receive refused because the session became another user’s is not replayed and not queued (Ruling F-2)', async () => {
    let switched = false;
    const ali = reply(200, { accessToken: 't2', user: { id: 'u2', name: 'Ali', role: 'STOREKEEPER', locale: 'en', homeProjectId: P1 }, company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' } });
    const saif = sessionReply('STOREKEEPER');
    const { mock } = render_({
      '/auth/refresh': () => (switched ? ali : saif),
      '/sync/reference': reply(200, referenceData()),
      '/sync/commands': reply(200, { results: [] }),
      [`/transfers/${T1}`]: reply(200, incoming),
      [`/transfers/${T1}/receive`]: () => {
        switched = true;
        return reply(401, { code: 'UNAUTHENTICATED' });
      },
    });
    const u = userEvent.setup();
    await screen.findByLabelText(/Cement/);
    await u.click(screen.getByRole('button', { name: 'Confirm receipt' }));
    expect(await screen.findByText(/Another account signed in on this phone/)).toBeInTheDocument();
    expect(posts(mock, `/transfers/${T1}/receive`)).toHaveLength(1);
    expect(await listMine('u')).toHaveLength(0);
    expect(await listMine('u2')).toHaveLength(0);
  });

  it('once the queued receipt has synced, the transfer is read again and the form does not come back', async () => {
    let reads = 0;
    const done = { ...incoming, status: 'RECEIVED', canReceive: false, canCancel: false, receivedAt: new Date().toISOString(), receivedBy: { id: 'u', name: 'Saif' }, lines: [{ ...incoming.lines[0]!, receivedQty: '10', shortQty: '0', shortValue: '0.00' }] };
    const { mock } = render_({
      '/auth/refresh': sessionReply('STOREKEEPER'),
      '/sync/reference': reply(200, referenceData()),
      '/sync/commands': (init) => {
        const { commands } = JSON.parse(init.body as string) as { commands: { id: string }[] };
        return reply(200, { results: commands.map((c) => ({ id: c.id, status: 'APPLIED', resultId: T1 })) });
      },
      [`/transfers/${T1}`]: () => { reads += 1; return reply(200, reads === 1 ? incoming : done); },
      [`/transfers/${T1}/receive`]: unreachable,
    });
    const u = userEvent.setup();
    await screen.findByLabelText(/Cement/);
    await u.click(screen.getByRole('button', { name: 'Confirm receipt' }));
    await waitFor(() => expect(callsTo(mock, '/sync/commands')).toHaveLength(1));
    await waitFor(() => expect(reads).toBe(2));
    expect(await listMine('u')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Confirm receipt' })).not.toBeInTheDocument();
    expect(screen.queryByText(QUEUED)).not.toBeInTheDocument();
  });

  describe('B6: a receipt queued near the back-date limit (fix round 1, T5-d)', () => {
    const WARNING = 'This may be refused when it syncs; a stores manager can record it.';
    async function receiveOffline(role: string, date: string) {
      await seedReference();
      await seedSnapshot(role);
      render_({ '/auth/refresh': unreachable, '/sync/commands': unreachable });
      const u = userEvent.setup();
      await screen.findByLabelText(/Cement/);
      fireEvent.change(screen.getByLabelText('Date received'), { target: { value: date } });
      await u.click(screen.getByRole('button', { name: 'Confirm receipt' }));
      expect(await screen.findByText(QUEUED)).toBeInTheDocument();
    }

    it('warns a storekeeper, and still queues the receipt', async () => {
      await receiveOffline('STOREKEEPER', localDate(-6));
      expect(screen.getByText(WARNING)).toBeInTheDocument();
      expect(await listMine('u')).toHaveLength(1);
    });

    it('does not warn for a receipt dated today', async () => {
      await receiveOffline('STOREKEEPER', localDate(0));
      expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
    });

    it('does not warn a stores manager', async () => {
      await receiveOffline('STORES_MANAGER', localDate(-7));
      expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
    });
  });

  it('B3: online with entries queued, a receipt is queued behind them, never posted', async () => {
    await enqueueCommand({ type: 'ISSUE', payload: { projectId: P1, itemId: 'x', qty: '1', occurredAt: new Date().toISOString() }, userId: 'u', userName: 'Saif', deviceId: 'd' });
    const { mock } = render_({
      '/auth/refresh': sessionReply('STOREKEEPER'),
      '/sync/reference': reply(200, referenceData()),
      '/sync/commands': unreachable,
      [`/transfers/${T1}`]: reply(200, incoming),
      [`/transfers/${T1}/receive`]: reply(200, incoming),
    });
    const u = userEvent.setup();
    await screen.findByLabelText(/Cement/);
    await u.click(screen.getByRole('button', { name: 'Confirm receipt' }));
    expect(await screen.findByText(QUEUED)).toBeInTheDocument();
    expect(posts(mock, `/transfers/${T1}/receive`)).toHaveLength(0);
    expect((await listMine('u')).map((c) => c.type)).toEqual(['ISSUE', 'TRANSFER_RECEIVE']);
  });

  it('a resubmit after a failed enqueue reuses the client id the first POST carried', async () => {
    const { mock } = render_({
      '/auth/refresh': sessionReply('STOREKEEPER'),
      '/sync/reference': reply(200, referenceData()),
      '/sync/commands': reply(200, { results: [] }),
      [`/transfers/${T1}`]: reply(200, incoming),
      [`/transfers/${T1}/receive`]: unreachable,
    });
    const u = userEvent.setup();
    await screen.findByLabelText(/Cement/);
    const broken = vi.spyOn(db.outbox, 'put').mockRejectedValueOnce(new Error('QuotaExceededError'));
    await u.click(screen.getByRole('button', { name: 'Confirm receipt' }));
    await waitFor(() => expect(broken).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm receipt' })).not.toBeDisabled());
    expect(await listMine('u')).toHaveLength(0);
    await u.click(screen.getByRole('button', { name: 'Confirm receipt' }));
    expect(await screen.findByText(QUEUED)).toBeInTheDocument();
    const [first, second] = posts(mock, `/transfers/${T1}/receive`).map((call) => bodyOf(call).clientCommandId);
    expect(second).toBe(first);
    expect((await listMine('u'))[0]!.id).toBe(first);
  });

  // M13-h: the same flows when the server is really gone (the ping fails too): the app goes into offline mode
  // between the two taps, and the invariants still hold.
  it('with no server (the ping fails too), a resubmit queues under the client id the first POST carried', async () => {
    // Final review I2: the 3 s between the pings on a test clock, not a real wait. Time still flows (the store and
    // React settle on it); only the confirmation wait is jumped.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    const { mock } = render_({
      '/auth/refresh': sessionReply('STOREKEEPER'),
      '/sync/reference': reply(200, referenceData()),
      '/sync/commands': unreachable,
      '/health/live': unreachable,
      [`/transfers/${T1}`]: reply(200, incoming),
      [`/transfers/${T1}/receive`]: unreachable,
    });
    const u = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
    await screen.findByLabelText(/Cement/);
    serverGoesAway();
    const broken = vi.spyOn(db.outbox, 'put').mockRejectedValueOnce(new Error('QuotaExceededError'));
    await u.click(screen.getByRole('button', { name: 'Confirm receipt' }));
    await waitFor(() => expect(broken).toHaveBeenCalled());
    // M13-h, fix round 1: two failed pings about 3 s apart before offline mode.
    await waitFor(() => expect(callsTo(mock, '/health/live').length).toBeGreaterThanOrEqual(1));
    await act(async () => { await vi.advanceTimersByTimeAsync(PING_CONFIRM_MS); });
    await waitFor(() => expect(callsTo(mock, '/health/live')).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm receipt' })).not.toBeDisabled());
    await u.click(screen.getByRole('button', { name: 'Confirm receipt' }));
    expect(await screen.findByText(QUEUED)).toBeInTheDocument();
    const [first] = posts(mock, `/transfers/${T1}/receive`).map((call) => bodyOf(call).clientCommandId);
    expect(first).toBeDefined();
    // D-044: whether or not a second POST went out, the queued entry is the first POST's id, so a POST that landed
    // is answered DUPLICATE at sync and never doubled.
    // Offline mode by the second tap: it was queued straight away, with no second POST.
    expect(posts(mock, `/transfers/${T1}/receive`)).toHaveLength(1);
    for (const call of posts(mock, `/transfers/${T1}/receive`)) expect(bodyOf(call).clientCommandId).toBe(first);
    const mine = await listMine('u');
    expect(mine).toHaveLength(1);
    expect(mine[0]!.id).toBe(first);
  });

  it('with no server at the receipt (the ping fails too), the queued receipt syncs once the server is back and the form does not come back', async () => {
    let reads = 0;
    let serverUp = false;
    const done = { ...incoming, status: 'RECEIVED', canReceive: false, canCancel: false, receivedAt: new Date().toISOString(), receivedBy: { id: 'u', name: 'Saif' }, lines: [{ ...incoming.lines[0]!, receivedQty: '10', shortQty: '0', shortValue: '0.00' }] };
    let refreshes = 0;
    const { mock } = render_({
      '/auth/refresh': () => { refreshes += 1; return refreshes === 1 || serverUp ? sessionReply('STOREKEEPER') : unreachable(); },
      '/sync/reference': () => (serverUp ? reply(200, referenceData()) : unreachable()),
      '/health/live': () => (serverUp ? reply(200, { status: 'ok' }) : unreachable()),
      '/sync/commands': (init) => {
        if (!serverUp) return unreachable();
        const { commands } = JSON.parse(init.body as string) as { commands: { id: string }[] };
        return reply(200, { results: commands.map((c) => ({ id: c.id, status: 'APPLIED', resultId: T1 })) });
      },
      [`/transfers/${T1}`]: () => { reads += 1; return reply(200, reads === 1 ? incoming : done); },
      [`/transfers/${T1}/receive`]: unreachable,
    });
    const u = userEvent.setup();
    await screen.findByLabelText(/Cement/);
    await u.click(screen.getByRole('button', { name: 'Confirm receipt' }));
    expect(await screen.findByText(QUEUED)).toBeInTheDocument();
    await waitFor(() => expect(callsTo(mock, '/health/live').length).toBeGreaterThan(0));
    expect(await listMine('u')).toHaveLength(1);
    // The server is back; the browser fires `online` (offline mode reconnects on it), and the queue drains.
    serverUp = true;
    window.dispatchEvent(new Event('online'));
    await waitFor(async () => expect(await listMine('u')).toHaveLength(0));
    expect(screen.queryByRole('button', { name: 'Confirm receipt' })).not.toBeInTheDocument();
  });

  describe('the transfers list (fix round 1, T5-e)', () => {
    it('offline, lists the cached incoming transfers, each linking to its detail', async () => {
      await seedReference();
      await seedSnapshot('STOREKEEPER');
      render_({ '/auth/refresh': unreachable, '/sync/commands': unreachable }, '/transfers');
      expect(await screen.findByRole('heading', { name: 'Incoming transfers', level: 1 })).toBeInTheDocument();
      const link = await screen.findByRole('link', { name: /Karen.* to .*Westlands/ });
      expect(link).toHaveAttribute('href', `/transfers/${T1}`);
      expect(screen.queryByRole('tab')).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'New transfer' })).not.toBeInTheDocument();
      await userEvent.setup().click(link);
      expect(await screen.findByRole('button', { name: 'Confirm receipt' })).toBeInTheDocument();
    });

    it('online, a list read that fails with NETWORK shows the cached incoming transfers', async () => {
      await seedReference();
      render_({
        '/auth/refresh': sessionReply('STOREKEEPER'),
        '/sync/reference': unreachable,
        '/sync/commands': reply(200, { results: [] }),
        '/transfers?direction=incoming': unreachable,
      }, '/transfers');
      expect(await screen.findByRole('link', { name: /Karen.* to .*Westlands/ })).toHaveAttribute('href', `/transfers/${T1}`);
    });
  });
});
