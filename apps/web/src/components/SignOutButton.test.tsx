import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { db } from '../offline/db';
import { readSnapshot } from '../offline/session';
import { useDirtyForm } from '../pwa/dirtyForm';
import { useUnsavedChanges } from '../pwa/unsavedChanges';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { AccountMenu } from './shell/AccountMenu';
import { SignOutButton } from './SignOutButton';

const session = {
  accessToken: 'tok1',
  user: { id: 'u', name: 'Saif', role: 'STOREKEEPER', locale: 'en', homeProjectId: 'p1' },
  company: { id: 'c', name: 'X', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
};
const command = (id: string, userId: string, userName: string) => ({
  id, type: 'ISSUE', payload: {}, createdAt: '2026-12-04T09:00:00.000Z', userId, userName, deviceId: 'd',
});

function State() {
  const { session: s } = useAuth();
  return <p data-testid="state">{s ? 'in' : 'out'}</p>;
}

async function signedIn() {
  const api = stubApi({ '/auth/refresh': reply(200, session), '/auth/logout': reply(204) });
  render(<AuthProvider><State /><SignOutButton /></AuthProvider>);
  await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('in'));
  await waitFor(async () => expect(await readSnapshot()).not.toBeNull());
  return api;
}

describe('SignOutButton', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('signs out at once when nothing of the user is queued', async () => {
    await db.outbox.put(command('other', 'u2', 'Amina')); // another user's entry does not count
    const api = await signedIn();
    await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('out'));
    expect(callsTo(api, '/auth/logout')).toHaveLength(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('warns that 2 queued entries stay on the phone, then keeps them while clearing the snapshot and reference', async () => {
    await db.outbox.bulkPut([command('c1', 'u', 'Saif'), command('c2', 'u', 'Saif')]);
    const api = await signedIn();
    await db.reference.put({ key: 'current', value: { asOf: 'x' } });

    await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('2 entries are waiting to sync');
    expect(callsTo(api, '/auth/logout')).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: 'Log out anyway' }));
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('out'));
    expect(callsTo(api, '/auth/logout')).toHaveLength(1);
    await waitFor(async () => expect(await readSnapshot()).toBeNull());
    expect(await db.reference.count()).toBe(0);
    expect(await db.outbox.count()).toBe(2);
  });

  it('cancels from the warning and stays signed in', async () => {
    await db.outbox.put(command('c1', 'u', 'Saif'));
    const api = await signedIn();
    await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
    await screen.findByRole('dialog');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('state')).toHaveTextContent('in');
    expect(callsTo(api, '/auth/logout')).toHaveLength(0);
  });

  describe('with unsaved input on a form that asks before it is left', () => {
    function Form() {
      const { guard } = useUnsavedChanges(true);
      return <>{guard}</>;
    }
    async function signedInOn(form: ReactNode, menu = false) {
      const api = stubApi({ '/auth/refresh': reply(200, session), '/auth/logout': reply(204) });
      render(<AuthProvider><State />{form}{menu ? <MemoryRouter><AccountMenu onSupport={() => undefined} /></MemoryRouter> : <SignOutButton />}</AuthProvider>);
      await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('in'));
      await waitFor(async () => expect(await readSnapshot()).not.toBeNull());
      return api;
    }
    const LEAVE = 'Leave this page?';

    it('asks first, and stays signed in on Cancel', async () => {
      const api = await signedInOn(<Form />);
      await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
      expect(await screen.findByRole('dialog', { name: LEAVE })).toHaveTextContent('What you typed here has not been saved and will be lost.');
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByTestId('state')).toHaveTextContent('in');
      expect(callsTo(api, '/auth/logout')).toHaveLength(0);

      await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Leave without saving' }));
      await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('out'));
      expect(callsTo(api, '/auth/logout')).toHaveLength(1);
    });

    it('then, with entries waiting to sync, asks about those, one question at a time, from the account menu too', async () => {
      await db.outbox.put(command('c1', 'u', 'Saif'));
      const api = await signedInOn(<Form />, true);
      await userEvent.click(screen.getByTestId('account-menu'));
      await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
      await screen.findByRole('dialog', { name: LEAVE });
      expect(screen.getAllByRole('dialog')).toHaveLength(1);
      await userEvent.click(screen.getByRole('button', { name: 'Leave without saving' }));
      const next = await screen.findByRole('dialog');
      expect(next).toHaveTextContent('1 entry is waiting to sync');
      expect(screen.getAllByRole('dialog')).toHaveLength(1);
      expect(callsTo(api, '/auth/logout')).toHaveLength(0);
      await userEvent.click(screen.getByRole('button', { name: 'Log out anyway' }));
      await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('out'));
      expect(callsTo(api, '/auth/logout')).toHaveLength(1);
      expect(await db.outbox.count()).toBe(1);
    });

    describe('that saves by itself', () => {
      /** Leaving its box starts a save; the test says how that save ends. */
      let end: (state: 'saved' | 'failed' | 'saving') => void = () => undefined;
      function SelfSaving() {
        const [state, setState] = useState<'typed' | 'saving' | 'saved' | 'failed'>('typed');
        end = (next) => act(() => setState(next));
        const { guard } = useUnsavedChanges(state !== 'saved', state === 'saving');
        return <><input aria-label="Count" onBlur={() => setState('saving')} />{guard}</>;
      }
      const pressed = async () => {
        const api = await signedInOn(<SelfSaving />);
        await userEvent.click(screen.getByLabelText('Count'));
        // Safari leaves the focus in the box when a button is pressed.
        fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Log out' })).toHaveAttribute('aria-busy', 'true');
        expect(callsTo(api, '/auth/logout')).toHaveLength(0);
        return api;
      };

      it('waits for the save on its way, then signs out without a question', async () => {
        const api = await pressed();
        end('saved');
        await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('out'));
        expect(callsTo(api, '/auth/logout')).toHaveLength(1);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });

      it('asks once that save has failed, and signs out if all is saved after all while it asks', async () => {
        const api = await pressed();
        end('failed');
        await screen.findByRole('dialog', { name: LEAVE });
        end('saving');
        expect(screen.getByRole('dialog', { name: LEAVE })).toBeInTheDocument();
        end('saved');
        await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('out'));
        expect(callsTo(api, '/auth/logout')).toHaveLength(1);
      });

      it('with entries waiting to sync, asks about those once it is saved', async () => {
        await db.outbox.put(command('c1', 'u', 'Saif'));
        const api = await pressed();
        end('saved');
        expect(await screen.findByRole('dialog')).toHaveTextContent('1 entry is waiting to sync');
        expect(callsTo(api, '/auth/logout')).toHaveLength(0);
      });
    });

    it('any other form asks until it is answered, even when nothing is left unsaved meanwhile', async () => {
      let clean: () => void = () => undefined;
      function Typed() {
        const [dirty, setDirty] = useState(true);
        clean = () => act(() => setDirty(false));
        return <>{useUnsavedChanges(dirty).guard}</>;
      }
      const api = await signedInOn(<Typed />);
      await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
      await screen.findByRole('dialog', { name: LEAVE });
      clean();
      expect(screen.getByRole('dialog', { name: LEAVE })).toBeInTheDocument();
      expect(callsTo(api, '/auth/logout')).toHaveLength(0);
    });

    it('a page that only holds back an update, with nothing to lose, is not asked about', async () => {
      function Held() {
        useDirtyForm(true);
        return null;
      }
      await signedInOn(<Held />);
      await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
      await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('out'));
    });
  });

  it('is busy while signing out', async () => {
    let finish: () => void = () => undefined;
    const api = stubApi({
      '/auth/refresh': reply(200, session),
      '/auth/logout': () => new Promise((resolve) => { finish = () => resolve(reply(204)); }),
    });
    render(<AuthProvider><State /><SignOutButton /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('in'));
    await waitFor(async () => expect(await readSnapshot()).not.toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
    await waitFor(() => expect(callsTo(api, '/auth/logout')).toHaveLength(1));
    const button = screen.getByRole('button', { name: 'Log out' });
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toBeDisabled();
    finish();
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('out'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Log out' })).not.toHaveAttribute('aria-busy'));
    expect(screen.getByRole('button', { name: 'Log out' })).toBeEnabled();
  });

  it('is busy while counting the queue', async () => {
    await signedIn();
    // The count is a read of the outbox: hold it open to see the button while it runs.
    let release: (n: number) => void = () => undefined;
    const count = vi.spyOn(db.outbox, 'where').mockImplementation((() => ({
      equals: () => ({ count: () => new Promise<number>((resolve) => { release = resolve; }) }),
    })) as never);
    await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
    expect(screen.getByRole('button', { name: 'Log out' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'Log out' })).toBeDisabled();
    count.mockRestore();
    release(1);
    await screen.findByRole('dialog');
    expect(screen.getByRole('button', { name: 'Log out' })).not.toHaveAttribute('aria-busy');
  });
});
