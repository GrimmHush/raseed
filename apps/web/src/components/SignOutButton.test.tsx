import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useCallback, useRef, useState, type ReactNode } from 'react';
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

  describe('with counts that are only on this device (D-246)', () => {
    const KEPT = 'raseed.count.u.c1.x';
    const OTHERS = 'raseed.count.u2.c1.x';
    const draft = { text: '5', at: 1, onPaper: false, version: 0 };
    beforeEach(() => {
      localStorage.setItem(KEPT, JSON.stringify({ drafts: { l1: draft, l2: draft }, sent: [] }));
      localStorage.setItem(OTHERS, JSON.stringify({ drafts: { l1: draft }, sent: [] }));
    });

    it('asks though their sheet is not open, then deletes this user\'s and no one else\'s', async () => {
      const api = await signedIn();
      await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
      expect(await screen.findByRole('dialog', { name: 'Counts not saved yet' })).toHaveTextContent('2 counted items have not reached the server');
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(callsTo(api, '/auth/logout')).toHaveLength(0);
      expect(localStorage.getItem(KEPT)).not.toBeNull();

      await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Log out anyway' }));
      await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('out'));
      expect(localStorage.getItem(KEPT)).toBeNull();
      expect(localStorage.getItem(OTHERS)).not.toBeNull();
    });

    it('counts an item that is unsaved in two tabs once, and the same item of two stock counts twice', async () => {
      localStorage.setItem('raseed.count.u.c1.y', JSON.stringify({ drafts: { l1: draft }, sent: [] }));
      localStorage.setItem('raseed.count.u.c2.x', JSON.stringify({ drafts: { l1: draft }, sent: [] }));
      await signedIn();
      await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
      const asked = await screen.findByRole('dialog', { name: 'Counts not saved yet' });
      expect(asked).toHaveTextContent('3 counted items have not reached the server');
      // True for one that is closed or out of reach too.
      expect(asked).toHaveTextContent('If you can still count there, open their stock count first to send them.');
    });

    it('takes the paper sheets of its user along', async () => {
      localStorage.setItem('raseed.paper.u.c1', '{"at":1,"on":"2026-12-20"}');
      localStorage.setItem('raseed.paper.u2.c1', '{"at":1,"on":"2026-12-20"}');
      await signedIn();
      await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Log out anyway' }));
      await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('out'));
      expect(localStorage.getItem('raseed.paper.u.c1')).toBeNull();
      expect(localStorage.getItem('raseed.paper.u2.c1')).not.toBeNull();
    });

    describe('with the app open in another tab', () => {
      const other = () => screen.getAllByTestId('state')[1]!;
      /** Two tabs of one browser: a change of the storage is told to the other. */
      async function twoTabs(second = session) {
        stubApi({ '/auth/refresh': reply(200, session), '/auth/logout': () => { throw new TypeError('offline'); } });
        render(<AuthProvider><State /><SignOutButton /></AuthProvider>);
        await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('in'));
        stubApi({ '/auth/refresh': reply(200, second), '/auth/logout': () => { throw new TypeError('offline'); } });
        render(<AuthProvider><State /></AuthProvider>);
        await waitFor(() => expect(other()).toHaveTextContent('in'));
      }
      const told = () => act(async () => { window.dispatchEvent(new StorageEvent('storage', { key: 'raseed.loggedOut' })); });

      it('a log out without a signal ends the session there too, but not before the question is answered', async () => {
        await twoTabs();
        await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
        await told();
        expect(other()).toHaveTextContent('in');
        expect(localStorage.getItem(KEPT)).not.toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Log out anyway' }));
        await waitFor(() => expect(screen.getAllByTestId('state')[0]).toHaveTextContent('out'));
        await told();
        expect(other()).toHaveTextContent('out');
      });

      it('a tab that was asleep learns of it as it is shown again; one of another user stays', async () => {
        await twoTabs();
        localStorage.setItem('raseed.loggedOut', 'u2.1');
        await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
        expect(other()).toHaveTextContent('in');
        localStorage.setItem('raseed.loggedOut', 'u.2');
        await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
        expect(other()).toHaveTextContent('out');
      });

      it('a window whose session was replaced only closes: the one that replaced it may be here, with its counts', async () => {
        stubApi({ '/auth/refresh': reply(200, session), '/auth/logout': reply(401, { code: 'SESSION_REPLACED' }) });
        render(<AuthProvider><State /><SignOutButton /></AuthProvider>);
        await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('in'));
        await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Log out anyway' }));
        await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('out'));
        expect(localStorage.getItem('raseed.loggedOut')).toBeNull();
        expect(localStorage.getItem(KEPT)).not.toBeNull();
      });

      it('an earlier log out does not end a session that began after it', async () => {
        localStorage.setItem('raseed.loggedOut', 'u.1');
        await twoTabs();
        await told();
        expect(other()).toHaveTextContent('in');
      });
    });

    it('asks about them before the entries waiting to sync', async () => {
      await db.outbox.put(command('c1', 'u', 'Saif'));
      await signedIn();
      await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
      await screen.findByRole('dialog', { name: 'Counts not saved yet' });
      await userEvent.click(screen.getByRole('button', { name: 'Log out anyway' }));
      expect(await screen.findByRole('dialog')).toHaveTextContent('1 entry is waiting to sync');
      expect(screen.getByTestId('state')).toHaveTextContent('in');
    });

    it('a session that ends by itself leaves them for its user', async () => {
      stubApi({ '/auth/refresh': reply(401, { code: 'SESSION_REPLACED' }) });
      render(<AuthProvider><State /></AuthProvider>);
      await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('out'));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
      expect(localStorage.getItem(KEPT)).not.toBeNull();
    });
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

    it('then asks about counts of a sheet that is not open', async () => {
      localStorage.setItem('raseed.count.u.c1.x', JSON.stringify({ drafts: { l1: { text: '5', at: 1, onPaper: false, version: 0 } }, sent: [] }));
      const api = await signedInOn(<Form />);
      await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
      await screen.findByRole('dialog', { name: LEAVE });
      await userEvent.click(screen.getByRole('button', { name: 'Leave without saving' }));
      expect(await screen.findByRole('dialog', { name: 'Counts not saved yet' })).toHaveTextContent('1 counted item has not reached the server');
      expect(callsTo(api, '/auth/logout')).toHaveLength(0);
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
      let end: (state: 'saved' | 'failed' | 'saving' | 'closed') => void = () => undefined;
      function SelfSaving() {
        const [state, setState] = useState<'typed' | 'saving' | 'saved' | 'failed' | 'closed'>('typed');
        const holds = useRef(true);
        end = (next) => act(() => { holds.current = next !== 'saved'; setState(next); });
        const held = useCallback(() => holds.current, []);
        // Closed under it (the count was posted): nothing can be saved there any more, and something was typed.
        const { guard } = useUnsavedChanges(state !== 'saved' && state !== 'closed', state === 'saving', held);
        return <><input aria-label="Count" onBlur={() => setState('saving')} />{guard}</>;
      }
      const pressed = async (menu = false) => {
        const api = await signedInOn(<SelfSaving />, menu);
        await userEvent.click(screen.getByLabelText('Count'));
        if (menu) await userEvent.click(screen.getByTestId('account-menu'));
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

      it('asks when what it saved to was closed meanwhile, and does not take that for a save', async () => {
        const api = await pressed();
        end('closed');
        await screen.findByRole('dialog', { name: LEAVE });
        cleanup();
        await pressed();
        end('failed');
        await screen.findByRole('dialog', { name: LEAVE });
        end('closed');
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
        expect(screen.getByRole('dialog', { name: LEAVE })).toBeInTheDocument();
        expect(screen.getByTestId('state')).toHaveTextContent('in');
        expect(callsTo(api, '/auth/logout')).toHaveLength(0);
      });

      it('does not ask about entries that went with the same signal', async () => {
        await db.outbox.put(command('c1', 'u', 'Saif'));
        await pressed();
        end('failed');
        await screen.findByRole('dialog', { name: LEAVE });
        await db.outbox.clear();
        end('saved');
        await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('out'));
      });

      it('the account menu stays open while it waits, so that it can ask', async () => {
        await pressed(true);
        fireEvent.pointerDown(document.body);
        act(() => screen.getByLabelText('Count').focus());
        await db.outbox.put(command('c1', 'u', 'Saif'));
        end('failed');
        expect(await screen.findByRole('dialog', { name: LEAVE })).toBeInTheDocument();
        // The focus goes back to the page between the two questions.
        await userEvent.click(screen.getByRole('button', { name: 'Leave without saving' }));
        expect(await screen.findByRole('dialog')).toHaveTextContent('1 entry is waiting to sync');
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
