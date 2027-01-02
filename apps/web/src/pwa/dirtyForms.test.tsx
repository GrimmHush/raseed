import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { OfflineProvider } from '../offline/OfflineProvider';
import { MovementEntry } from '../routes/MovementEntry';
import { MovementSeveral } from '../routes/MovementSeveral';
import { TransferDetail } from '../routes/TransferDetail';
import { stubApi } from '../test/stubApi';
import { T1, seedReference, seedSnapshot, unreachable } from '../test/offlineFixtures';
import { registerUpdates, resetUpdateStore } from './updateStore';

const hooks = vi.hoisted(() => ({
  updateSW: vi.fn(async () => {}),
  options: {} as { onNeedRefresh?: () => void },
}));
vi.mock('virtual:pwa-register', () => ({
  registerSW: (options: typeof hooks.options) => {
    hooks.options = options;
    return hooks.updateSW;
  },
}));

/** D-047: Reload asks first when the real movement forms hold unsaved input. */
describe('the update banner over the real forms', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    hooks.updateSW.mockClear();
    resetUpdateStore();
    registerUpdates();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function mount(path: string, element: JSX.Element, route: string) {
    stubApi({ '/auth/refresh': unreachable, '/sync/commands': unreachable });
    render(
      <AuthProvider>
        <OfflineProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path={route} element={element} />
            </Routes>
          </MemoryRouter>
        </OfflineProvider>
      </AuthProvider>,
    );
  }

  async function reloadAndExpectAsk() {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    act(() => hooks.options.onNeedRefresh?.());
    const banner = screen.getByText('New version available').closest('[role="status"]') as HTMLElement;
    await userEvent.click(within(banner).getByRole('button', { name: 'Reload' }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(hooks.updateSW).not.toHaveBeenCalled();
  }

  it('MovementEntry with a typed quantity', async () => {
    await seedReference();
    await seedSnapshot('STOREKEEPER');
    mount('/movements/new', <MovementEntry />, '/movements/new');
    fireEvent.change(await screen.findByLabelText(/^Quantity/), { target: { value: '4' } });
    await reloadAndExpectAsk();
  });

  it('MovementSeveral with a typed quantity', async () => {
    await seedReference();
    await seedSnapshot('STOREKEEPER');
    mount('/movements/several', <MovementSeveral />, '/movements/several');
    fireEvent.change(await screen.findByLabelText(/^Quantity/), { target: { value: '4' } });
    await reloadAndExpectAsk();
  });

  it('ReceiveForm with an edited received quantity', async () => {
    await seedReference();
    await seedSnapshot('STOREKEEPER');
    mount(`/transfers/${T1}`, <TransferDetail />, '/transfers/:id');
    const qty = await screen.findByLabelText(/Cement/);
    await userEvent.clear(qty);
    await userEvent.type(qty, '6');
    await reloadAndExpectAsk();
  });
});
