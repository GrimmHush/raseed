import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { OfflineProvider } from '../offline/OfflineProvider';
import { listMine } from '../offline/outbox';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { L1, T1, incoming, referenceData, seedReference, seedSnapshot, sessionReply, unreachable } from '../test/offlineFixtures';
import { TransferDetail } from './TransferDetail';

function render_(handlers: Parameters<typeof stubApi>[0]) {
  const mock = stubApi(handlers);
  const utils = render(
    <AuthProvider>
      <OfflineProvider>
        <MemoryRouter initialEntries={[`/transfers/${T1}`]}>
          <Routes>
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

describe('TransferDetail offline (D-046, Task 5)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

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
});
