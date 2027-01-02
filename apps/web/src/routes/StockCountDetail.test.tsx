import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, Link, MemoryRouter, Route, RouterProvider, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StockCountLine } from '@raseed/shared';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { CEMENT, COUNT, SAND, countLine, countReview, countSession, countView, countedLine } from '../test/stockCountFixtures';
import { bodyOf, callsTo, deferred, fileReply, reply, spyOnSave, stubApi, type Reply } from '../test/stubApi';
import { StockCountDetail } from './StockCountDetail';

const AT = `/stock-counts/${COUNT}`;
const LINES = `${AT}/lines`;

function SignedIn({ children }: { children: React.ReactNode }) {
  return useAuth().session ? <>{children}</> : null;
}

function open(handlers: Parameters<typeof stubApi>[0], role = 'STORES_MANAGER', timezone?: string) {
  const mock = stubApi({ '/auth/refresh': countSession(role, timezone), [AT]: reply(200, countView()), ...handlers });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={[AT]}>
        <SignedIn><Routes><Route path="/stock-counts/:id" element={<StockCountDetail />} /></Routes></SignedIn>
      </MemoryRouter>
    </AuthProvider>,
  );
  return mock;
}

/** Answers a save as the server does: each line at its next version. */
const saves = (init: RequestInit) => {
  const { lines } = bodyOf([null, init]) as { lines: { lineId: string; version: number; countedQty: string | null }[] };
  return reply(200, {
    serverTime: new Date().toISOString(),
    lines: lines.map(({ lineId, version, countedQty }): StockCountLine => {
      const line = { ...(lineId === 'l1' ? CEMENT : SAND), version };
      return countedQty === null ? { ...line, version: version + 1 } : countedLine(line, countedQty, 'Saif');
    }),
  });
};
const box = <T extends HTMLElement = HTMLElement>(name: string | RegExp) => screen.findByRole<T>('textbox', { name });
type SentLine = { lineId: string; version: number; countedQty: string | null; countedAgoMs: number };
const sentWhole = (mock: ReturnType<typeof stubApi>) => callsTo(mock, LINES).map((call) => bodyOf(call).lines as SentLine[]);
/** Each save's lines, without how long ago they were counted. */
const sent = (mock: ReturnType<typeof stubApi>) => sentWhole(mock).map((lines) => lines.map(({ countedAgoMs: _ago, ...line }) => line));
/** The browser moves the caret: Chrome, Firefox and Safari tell the box of it, older ones the document. */
const caret = (input: HTMLInputElement, from: number, to = from, tell: EventTarget = input) => {
  input.setSelectionRange(from, to);
  fireEvent(tell as Element, new Event('selectionchange', { bubbles: true }));
};
/** Long enough after a press for the browser to have put its own caret down. */
const settled = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 750)); });
/** The clock `ms` later, for what reads `Date.now()`. */
const later = (ms: number) => { const now = Date.now(); vi.spyOn(Date, 'now').mockReturnValue(now + ms); };
/** Cement as this user's own save leaves it. */
const own = (countedQty: string): StockCountLine => ({ ...countedLine(CEMENT, countedQty), countedBy: { id: 'u', name: 'Saif' } });
const button = (name: string) => screen.getByRole('button', { name });

describe('StockCountDetail', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  describe('counting', () => {
    it('saves a count as its box is left, moves on with Enter, and keeps the tally', async () => {
      const mock = open({ [LINES]: saves });
      const cement = await box(/CEM-01/);
      expect(screen.getByText('0 of 2 counted')).toBeInTheDocument();
      // Arabic digits from a phone's keyboard are taken as digits.
      await userEvent.type(cement, '٩٧{Enter}');
      expect(await box(/SND-01/)).toHaveFocus();
      expect(await screen.findByText('1 of 2 counted')).toBeInTheDocument();
      expect(await screen.findByText(/Counted by/)).toHaveTextContent('Saif');
      // Typed again: a recount is saved even at the same figure, at the line's new version.
      await userEvent.clear(cement);
      await userEvent.type(cement, '97');
      await userEvent.tab();
      await waitFor(() => expect(sent(mock)).toEqual([
        [{ lineId: 'l1', version: 0, countedQty: '97' }],
        [{ lineId: 'l1', version: 1, countedQty: '97' }],
      ]));
      await userEvent.clear(cement);
      await userEvent.tab();
      await waitFor(() => expect(sent(mock).at(-1)).toEqual([{ lineId: 'l1', version: 2, countedQty: null }]));
      expect(await screen.findByText('0 of 2 counted')).toBeInTheDocument();
    });

    it('the same digit typed over the selected one is a recount; passing through with Enter is not', async () => {
      const mock = open({ [AT]: reply(200, countView({ lines: [countedLine(CEMENT, '5'), SAND] })), [LINES]: saves });
      const cement = await box(/CEM-01/);
      // When it was last counted is on the line, in the company's time.
      expect(screen.getByText(/Counted by/)).toHaveTextContent('2026-12-20 11:00');
      await userEvent.type(cement, '{Enter}');
      expect(sent(mock)).toEqual([]);
      await userEvent.type(cement, '5', { initialSelectionStart: 0, initialSelectionEnd: 1 });
      await userEvent.tab();
      await waitFor(() => expect(sent(mock)).toEqual([[{ lineId: 'l1', version: 1, countedQty: '5' }]]));
    });

    it('going into a box selects its number, so that typing it again replaces it; a second press places the caret', async () => {
      const mock = open({ [AT]: reply(200, countView({ lines: [countedLine(CEMENT, '5'), countedLine(SAND, '12')] })), [LINES]: saves });
      const cement = await box(/CEM-01/);
      await userEvent.click(cement);
      await userEvent.keyboard('5{Enter}12{Enter}');
      await waitFor(() => expect(sent(mock).flat().map((l) => l.countedQty)).toEqual(['5', '12']));
      await userEvent.click(cement);
      await userEvent.click(cement);
      await userEvent.keyboard('0');
      expect(cement).toHaveValue('50');
    });

    it('the first digit typed in a box begins a new number where the browser drops the selection (Safari); a key that moves the caret changes it', async () => {
      const mock = open({ [AT]: reply(200, countView({ lines: [countedLine(CEMENT, '5'), countedLine(SAND, '12')] })), [LINES]: saves });
      const cement = await box<HTMLInputElement>(/CEM-01/);
      await userEvent.click(cement);
      caret(cement, 1);
      await userEvent.keyboard('5');
      expect(cement).toHaveValue('5');
      await userEvent.keyboard('0{Enter}');
      await waitFor(() => expect(sent(mock).flat().map((l) => l.countedQty)).toEqual(['50']));
      // Enter moved on to the next box, which is then pressed: the number is still replaced.
      const sand = await box<HTMLInputElement>(/SND-01/);
      await userEvent.click(sand);
      sand.setSelectionRange(2, 2);
      await userEvent.keyboard('12{Enter}');
      await waitFor(() => expect(sent(mock).flat().map((l) => l.countedQty)).toEqual(['50', '12']));
      await userEvent.click(sand);
      await userEvent.keyboard('{ArrowRight}7');
      expect(sand).toHaveValue('127');
    });

    it.each([['in its middle', 1, '192'], ['to its end', 2, '129'], ['to its start', 0, '912']])('a caret moved by hand %s (a phone\'s handle) changes the number', async (_where, at, want) => {
      open({ [AT]: reply(200, countView({ lines: [countedLine(CEMENT, '12'), countedLine(SAND, '12')] })), [LINES]: saves });
      for (const [name, tell] of [[/CEM-01/, null], [/SND-01/, document]] as const) {
        const input = await box<HTMLInputElement>(name);
        await userEvent.click(input);
        await settled();
        caret(input, at, at, tell ?? input);
        await userEvent.keyboard('9');
        expect(input).toHaveValue(want);
      }
    });

    it('Arabic digits typed in the middle of a number stay together, as western ones do', async () => {
      const mock = open({ [AT]: reply(200, countView({ lines: [countedLine(CEMENT, '12'), SAND] })), [LINES]: saves });
      const cement = await box<HTMLInputElement>(/CEM-01/);
      await userEvent.click(cement);
      await userEvent.keyboard('{ArrowLeft}');
      cement.setSelectionRange(1, 1);
      await userEvent.keyboard('٥٧{Enter}');
      await waitFor(() => expect(sent(mock)).toEqual([[{ lineId: 'l1', version: 1, countedQty: '1572' }]]));
    });

    it('a caret moved by hand counts though the browser says nothing of it, and no key was pressed', async () => {
      open({ [AT]: reply(200, countView({ lines: [countedLine(CEMENT, '12'), SAND] })), [LINES]: saves });
      const cement = await box<HTMLInputElement>(/CEM-01/);
      await userEvent.click(cement);
      await settled();
      cement.setSelectionRange(2, 2);
      // As a phone's keyboard or dictation puts text in.
      fireEvent(cement, new InputEvent('beforeinput', { data: '5', inputType: 'insertText', bubbles: true }));
      cement.setRangeText('5', 2, 2, 'end');
      fireEvent(cement, new InputEvent('input', { data: '5', inputType: 'insertText', bubbles: true }));
      expect(cement).toHaveValue('125');
    });

    it.each([0, 1, 2])('a caret the browser itself puts down after a press (at %i) changes nothing, however late the person types', async (at) => {
      open({ [AT]: reply(200, countView({ lines: [countedLine(CEMENT, '12'), SAND] })), [LINES]: saves });
      const cement = await box<HTMLInputElement>(/CEM-01/);
      await userEvent.click(cement);
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
      caret(cement, at);
      await settled();
      // What is seen is what happens: all of it is selected again.
      expect([cement.selectionStart, cement.selectionEnd]).toEqual([0, 2]);
      await userEvent.keyboard('5');
      expect(cement).toHaveValue('5');
    });

    it('a caret the browser puts down after a slow press changes nothing either', async () => {
      open({ [AT]: reply(200, countView({ lines: [CEMENT, countedLine(SAND, '12')] })), [LINES]: saves });
      const sand = await box<HTMLInputElement>(/SND-01/);
      fireEvent.pointerDown(sand);
      act(() => sand.focus());
      await settled();
      fireEvent.pointerUp(sand);
      caret(sand, 2);
      fireEvent.click(sand);
      await settled();
      await userEvent.keyboard('7');
      expect(sand).toHaveValue('7');
    });

    it('a saved number written shorter under the person who came back to its box is still replaced', async () => {
      const slow = deferred<Reply>();
      open({ [LINES]: () => slow.promise });
      const cement = await box<HTMLInputElement>(/CEM-01/);
      await userEvent.type(cement, '8.0{Enter}');
      await userEvent.click(cement);
      slow.resolve(reply(200, { serverTime: new Date().toISOString(), lines: [own('8')] }));
      await waitFor(() => expect(cement).toHaveValue('8'));
      expect([cement.selectionStart, cement.selectionEnd]).toEqual([0, 1]);
      await userEvent.keyboard('8');
      expect(cement).toHaveValue('8');
    });

    it('passing through a box whose count could not be saved does not send it again', async () => {
      const mock = open({ [LINES]: reply(503, { code: 'SERVER_BUSY' }) });
      const cement = await box(/CEM-01/);
      await userEvent.type(cement, '97');
      await userEvent.tab();
      await screen.findByText('Not saved yet');
      for (let i = 0; i < 5; i += 1) { fireEvent.focus(cement); fireEvent.blur(cement); }
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
      expect(sent(mock)).toHaveLength(1);
    });

    it('a save says when it was sent in the server\'s time, whatever this device\'s clock says', async () => {
      const ahead = () => new Date(Date.now() + 3_600_000).toISOString();
      const mock = open({ [AT]: () => reply(200, countView({ serverTime: ahead() })), [LINES]: saves });
      await userEvent.type(await box(/CEM-01/), '97{Enter}');
      await waitFor(() => expect(sent(mock)).toHaveLength(1));
      const sentAt = Date.parse(bodyOf(callsTo(mock, LINES)[0]).sentAt as string);
      expect(Math.abs(sentAt - Date.parse(ahead()))).toBeLessThan(5_000);
    });

    it('a save that takes long marks its counts before it is given up', async () => {
      const slow = deferred<Reply>();
      open({ [LINES]: () => slow.promise });
      const cement = await box(/CEM-01/);
      await userEvent.type(cement, '97');
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        act(() => cement.blur());
        await act(() => vi.advanceTimersByTimeAsync(2_000));
        expect(screen.queryByText('Not saved yet')).toBeNull();
        await act(() => vi.advanceTimersByTimeAsync(2_000));
        expect(screen.getByText('Not saved yet')).toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
      slow.resolve(reply(200, { serverTime: new Date().toISOString(), lines: [own('97')] }));
      await waitFor(() => expect(screen.queryByText('Not saved yet')).toBeNull());
    });

    it('a finished count is sent though the focus came back to its box, and the connection is not said to be missing', async () => {
      let down = true;
      const mock = open({ [LINES]: (init) => { if (down) throw new TypeError('offline'); return saves(init); } });
      await userEvent.type(await box(/SND-01/), '22{Enter}');
      await screen.findByText('Not saved yet');
      await userEvent.type(await box(/CEM-01/), '11{Enter}');
      expect(await box(/SND-01/)).toHaveFocus();
      down = false;
      fireEvent(window, new Event('online'));
      await waitFor(() => expect(sent(mock).at(-1)).toEqual([{ lineId: 'l2', version: 0, countedQty: '22' }, { lineId: 'l1', version: 0, countedQty: '11' }]));
      await waitFor(() => expect(screen.queryByText(/No connection/)).toBeNull());
      expect(screen.getByText('2 of 2 counted')).toBeInTheDocument();
    });

    it('a clash stays until it is answered, whatever is typed in the box meanwhile', async () => {
      let calls = 0;
      const mock = open({ [LINES]: (init) => (++calls === 1 ? reply(409, { code: 'STALE_WRITE', details: { current: [countedLine(CEMENT, '30', 'Otieno')] } }) : saves(init)) });
      const cement = await box(/CEM-01/);
      await userEvent.type(cement, '7{Enter}');
      await screen.findByText(/here meanwhile/);
      await userEvent.type(cement, '12{Enter}');
      expect(screen.getByText(/here meanwhile/)).toBeInTheDocument();
      expect(calls).toBe(1);
      await userEvent.click(button('Save mine'));
      await waitFor(() => expect(sent(mock)[1]).toEqual([{ lineId: 'l1', version: 1, countedQty: '12' }]));
    });

    it('a count of someone else that arrives with Add an item under an unsaved one is a clash too', async () => {
      let down = true;
      const theirs = countedLine(CEMENT, '40', 'Otieno');
      const mock = open({
        [`${AT}/items`]: reply(201, theirs),
        '/catalog/items?q=cem': reply(200, { items: [{ ...CEMENT.item, categoryId: 'c', minQty: null, active: true }], nextCursor: null }),
        [LINES]: () => { if (down) throw new TypeError('offline'); return reply(409, { code: 'STALE_WRITE', details: { current: [theirs] } }); },
      });
      await userEvent.type(await box(/CEM-01/), '77{Enter}');
      await screen.findByText('Not saved yet');
      await userEvent.click(button('Add an item'));
      await userEvent.type(await screen.findByRole('combobox'), 'cem');
      await userEvent.click(await screen.findByRole('option', { name: /CEM-01/ }));
      await waitFor(async () => expect(await box(/CEM-01/)).toHaveFocus());
      down = false;
      fireEvent(window, new Event('online'));
      expect(await screen.findByText(/counted .*40.* here meanwhile/)).toHaveTextContent('Otieno');
      expect(sent(mock).at(-1)).toEqual([{ lineId: 'l1', version: 0, countedQty: '77' }]);
    });

    it('a correction replaces this sheet\'s own count whose answer was lost, without a question', async () => {
      let calls = 0;
      const mock = open({ [LINES]: (init) => {
        calls += 1;
        if (calls === 1) throw new TypeError('offline');
        return calls === 2 ? reply(409, { code: 'STALE_WRITE', details: { current: [own('5')] } }) : saves(init);
      } });
      const cement = await box(/CEM-01/);
      await userEvent.type(cement, '5{Enter}');
      await screen.findByText('Not saved yet');
      await userEvent.type(cement, '57{Enter}');
      await waitFor(() => expect(sent(mock)).toEqual([
        [{ lineId: 'l1', version: 0, countedQty: '5' }], [{ lineId: 'l1', version: 0, countedQty: '57' }], [{ lineId: 'l1', version: 1, countedQty: '57' }],
      ]));
      await waitFor(() => expect(screen.queryByText('Not saved yet')).toBeNull());
      expect(screen.queryByText(/here meanwhile/)).toBeNull();
    });

    it.each([['the first', '5', 4], ['the second', '57', 3]])('two saves lost in a row, of which %s was saved: no question, and the last number stands', async (_which, landed, needed) => {
      let calls = 0;
      const mock = open({ [LINES]: (init) => {
        calls += 1;
        if (calls <= 2) throw new TypeError('offline');
        return calls === 3 ? reply(409, { code: 'STALE_WRITE', details: { current: [own(landed)] } }) : saves(init);
      } });
      const cement = await box(/CEM-01/);
      await userEvent.type(cement, '5{Enter}');
      await screen.findByText('Not saved yet');
      await userEvent.type(cement, '57{Enter}');
      await waitFor(() => expect(calls).toBe(2));
      fireEvent(window, new Event('online'));
      await waitFor(() => expect(screen.queryByText('Not saved yet')).toBeNull());
      expect(cement).toHaveValue('57');
      expect(screen.queryByText(/here meanwhile/)).toBeNull();
      expect(sent(mock)).toHaveLength(needed);
    });

    it('a count taken back after its answer was lost is cleared on the server too', async () => {
      let calls = 0;
      const mock = open({ [LINES]: (init) => {
        calls += 1;
        if (calls === 1) throw new TypeError('offline');
        return calls === 2 ? reply(409, { code: 'STALE_WRITE', details: { current: [own('5')] } }) : saves(init);
      } });
      const cement = await box(/CEM-01/);
      await userEvent.type(cement, '5{Enter}');
      await screen.findByText('Not saved yet');
      await userEvent.clear(cement);
      await userEvent.tab();
      await waitFor(() => expect(sent(mock).slice(1)).toEqual([
        [{ lineId: 'l1', version: 0, countedQty: null }], [{ lineId: 'l1', version: 1, countedQty: null }],
      ]));
      expect(await screen.findByText('0 of 2 counted')).toBeInTheDocument();
      expect(cement).toHaveValue('');
      expect(screen.queryByText('Not saved yet')).toBeNull();
    });

    it('"Save mine" that finds no connection is not asked about again when it is sent later', async () => {
      let calls = 0;
      const theirs = countedLine(CEMENT, '30', 'Otieno');
      const mock = open({ [LINES]: (init) => {
        calls += 1;
        if (calls === 2) throw new TypeError('offline');
        const [line] = bodyOf([null, init]).lines as SentLine[];
        return line!.version === 0 ? reply(409, { code: 'STALE_WRITE', details: { current: [theirs] } }) : saves(init);
      } });
      await userEvent.type(await box(/CEM-01/), '7{Enter}');
      await userEvent.click(await screen.findByRole('button', { name: 'Save mine' }));
      await screen.findByText('Not saved yet');
      fireEvent(window, new Event('online'));
      await waitFor(() => expect(sent(mock).at(-1)).toEqual([{ lineId: 'l1', version: 1, countedQty: '7' }]));
      await waitFor(() => expect(screen.queryByText('Not saved yet')).toBeNull());
      expect(calls).toBe(3);
      expect(screen.queryByText(/here meanwhile/)).toBeNull();
    });

    it('a number interrupted by another app is not saved half typed: its line says so, and it goes on where it was left', async () => {
      const mock = open({ [LINES]: saves });
      const cement = await box(/CEM-01/);
      await userEvent.type(cement, '1');
      // The window loses the focus and gets it back; the box stays the page's active element.
      fireEvent.blur(cement);
      expect(await screen.findByText('Not saved yet')).toBeInTheDocument();
      fireEvent(window, new Event('online'));
      fireEvent.focus(cement);
      await userEvent.keyboard('2{Enter}');
      await waitFor(() => expect(sent(mock)).toEqual([[{ lineId: 'l1', version: 0, countedQty: '12' }]]));
      await waitFor(() => expect(screen.queryByText('Not saved yet')).toBeNull());
    });

    it('a finished number left for another app is saved as its box is left after the return, though nothing more is typed', async () => {
      const mock = open({ [LINES]: saves });
      const cement = await box(/CEM-01/);
      await userEvent.type(cement, '12');
      fireEvent.blur(cement);
      fireEvent.focus(cement);
      await userEvent.tab();
      await waitFor(() => expect(sent(mock)).toEqual([[{ lineId: 'l1', version: 0, countedQty: '12' }]]));
    });

    describe('when the phone drops the page', () => {
      const keys = () => Object.keys(localStorage).filter((key) => key.startsWith('raseed.count.'));
      const offline = () => { throw new TypeError('offline'); };
      /** Types, and opens the page again as a new one: dropping a page runs none of its clean-up. */
      async function dropped(type: () => Promise<void>, handler: (init: RequestInit) => Reply | Promise<Reply> = saves) {
        const first = open({ [LINES]: handler });
        await type();
        expect(keys()).toHaveLength(1);
        cleanup();
        return first;
      }
      const one = async () => userEvent.type(await box(/CEM-01/), '1');

      it('a number still being typed is in its box again, said to be unfinished, and goes on from there', async () => {
        await dropped(one);
        const mock = open({ [LINES]: saves });
        const cement = await box(/CEM-01/);
        expect(cement).toHaveValue('1');
        expect(cement).toHaveFocus();
        expect(screen.getByText(/closed while this number was typed/)).toBeInTheDocument();
        await userEvent.click(cement);
        await userEvent.keyboard('2{Enter}');
        await waitFor(() => expect(sent(mock)).toEqual([[{ lineId: 'l1', version: 0, countedQty: '12' }]]));
        expect(screen.queryByText(/closed while this number was typed/)).toBeNull();
        expect(keys()).toEqual([]);
      });

      it('a number nobody touched since is saved by no one leaving its box, by Review or by another line', async () => {
        await dropped(one);
        const mock = open({ [LINES]: saves });
        const cement = await box(/CEM-01/);
        expect(cement).toHaveFocus();
        await userEvent.tab();
        await userEvent.click(cement);
        await userEvent.type(await box(/SND-01/), '40{Enter}');
        await waitFor(() => expect(sent(mock)).toEqual([[{ lineId: 'l2', version: 0, countedQty: '40' }]]));
        await userEvent.click(button('Review'));
        expect(await screen.findByText(/Some counts are not saved/)).toBeInTheDocument();
        expect(sent(mock)).toHaveLength(1);
        // Dropped once more, it is still the same.
        cleanup();
        open({ [LINES]: saves });
        expect(await box(/CEM-01/)).toHaveValue('1');
        expect(screen.getByText(/closed while this number was typed/)).toBeInTheDocument();
      });

      it.each([['its button', () => userEvent.click(button('Save as it is'))], ['Enter', () => userEvent.keyboard('{Enter}')]])('a finished number is saved with %s, at the moment it was typed', async (_how, press) => {
        await dropped(async () => userEvent.type(await box(/CEM-01/), '12'));
        later(600_000);
        const mock = open({ [LINES]: saves });
        await box(/CEM-01/);
        await press();
        await waitFor(() => expect(sentWhole(mock)).toHaveLength(1));
        expect(sentWhole(mock)[0]![0]).toMatchObject({ lineId: 'l1', countedQty: '12' });
        expect(sentWhole(mock)[0]![0]!.countedAgoMs).toBeGreaterThanOrEqual(600_000);
      });

      it('typed from paper, comes back with the paper and its time', async () => {
        const view = countView();
        await dropped(async () => {
          await userEvent.click(await screen.findByRole('checkbox', { name: /paper/ }));
          fireEvent.change(screen.getByLabelText(/^When/), { target: { value: (screen.getByLabelText(/^When/) as HTMLInputElement).min } });
          await one();
        });
        open({ [AT]: reply(200, view), [LINES]: saves });
        expect(await box(/CEM-01/)).toHaveValue('1');
        expect(screen.getByRole('checkbox', { name: /paper/ })).toBeChecked();
        const when = screen.getByLabelText<HTMLInputElement>(/^When/);
        expect(when.value).toBe(when.min);
      });

      it('gets the focus once a page held hidden on its first load shows', async () => {
        await dropped(one);
        const real = HTMLElement.prototype.focus;
        // jsdom focuses what is hidden; a browser does not.
        vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function focus(this: HTMLElement) { if (!this.closest('[hidden]')) real.call(this); });
        document.body.hidden = true;
        try {
          open({ [LINES]: saves });
          await screen.findByText(/closed while this number was typed/);
          expect(document.body).toHaveFocus();
        } finally {
          document.body.hidden = false;
        }
        await waitFor(async () => expect(await box(/CEM-01/)).toHaveFocus());
      });

      it('every count that waited for a signal is sent once the sheet opens, each with its own moment and version', async () => {
        const lines = [CEMENT, { ...SAND, version: 3 }, countLine(3, 'PNT-01', 'Paint')];
        open({ [AT]: reply(200, countView({ lines })), [LINES]: offline });
        await userEvent.type(await box(/CEM-01/), '97{Enter}');
        await screen.findByText('Not saved yet');
        later(300_000);
        await userEvent.type(await box(/SND-01/), '40{Enter}');
        await userEvent.type(await box(/PNT-01/), '6');
        cleanup();
        later(300_000);
        const mock = open({ [AT]: reply(200, countView({ lines })), [LINES]: saves });
        await waitFor(() => expect(sent(mock)).toEqual([[{ lineId: 'l1', version: 0, countedQty: '97' }, { lineId: 'l2', version: 3, countedQty: '40' }]]));
        const [cement, sand] = sentWhole(mock)[0]!;
        expect(cement!.countedAgoMs).toBeGreaterThanOrEqual(600_000);
        expect(sand!.countedAgoMs).toBeGreaterThanOrEqual(300_000);
        expect(sand!.countedAgoMs).toBeLessThan(600_000);
        // The one still being typed waits for the person.
        expect(await box(/PNT-01/)).toHaveValue('6');
        cleanup();
        const again = open({ [AT]: reply(200, countView({ lines })), [LINES]: saves });
        await box(/CEM-01/);
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
        expect(sent(again)).toEqual([]);
      });

      it('a count that fails again after the page came back waits on, and survives the next drop too', async () => {
        await dropped(async () => userEvent.type(await box(/CEM-01/), '97{Enter}'), offline);
        open({ [LINES]: offline });
        expect(await screen.findByText('Not saved yet')).toBeInTheDocument();
        cleanup();
        const mock = open({ [LINES]: saves });
        expect(await screen.findByText('1 of 2 counted')).toBeInTheDocument();
        expect(sent(mock)).toHaveLength(1);
      });

      it('one that someone else counted meanwhile is asked about, and theirs is not overwritten', async () => {
        await dropped(async () => userEvent.type(await box(/CEM-01/), '97{Enter}'), offline);
        const theirs = countedLine(CEMENT, '90', 'Otieno');
        const mock = open({
          [AT]: reply(200, countView({ lines: [theirs, SAND] })),
          [LINES]: (init) => (sentWhole(mock).length === 1 ? reply(409, { code: 'STALE_WRITE', details: { current: [theirs] } }) : saves(init)),
        });
        expect(await screen.findByText(/counted .*90.* here meanwhile/)).toHaveTextContent('Otieno');
        expect(sent(mock)).toEqual([[{ lineId: 'l1', version: 0, countedQty: '97' }]]);
        expect(await box(/CEM-01/)).toHaveValue('97');
        await userEvent.click(button('Keep theirs'));
        expect(await box(/CEM-01/)).toHaveValue('90');
        expect(keys()).toEqual([]);
      });

      it('one that reached the server before its answer could arrive is no clash, and is not written twice', async () => {
        await dropped(async () => userEvent.type(await box(/CEM-01/), '12{Enter}'), () => new Promise<Reply>(() => undefined));
        const mine = own('12');
        const mock = open({ [AT]: reply(200, countView({ lines: [mine, SAND] })), [LINES]: reply(409, { code: 'STALE_WRITE', details: { current: [mine] } }) });
        await waitFor(() => expect(keys()).toEqual([]));
        expect(sent(mock)).toHaveLength(1);
        expect(screen.queryByText(/here meanwhile/)).toBeNull();
      });

      it('a number typed while its line\'s earlier save was on its way is no clash with that save', async () => {
        const slow = deferred<Reply>();
        await dropped(async () => {
          const first = await box(/CEM-01/);
          await userEvent.type(first, '12{Enter}');
          await userEvent.click(first);
          await userEvent.keyboard('125');
          await act(async () => slow.resolve(reply(200, { serverTime: new Date().toISOString(), lines: [own('12')] })));
          await screen.findByText('1 of 2 counted');
        }, () => slow.promise);
        const mock = open({ [AT]: reply(200, countView({ lines: [own('12'), SAND] })), [LINES]: saves });
        expect(await box(/CEM-01/)).toHaveValue('125');
        await userEvent.keyboard('{Enter}');
        await waitFor(() => expect(sent(mock)).toEqual([[{ lineId: 'l1', version: 1, countedQty: '125' }]]));
      });

      it.each(['POSTED', 'CANCELLED'] as const)('a stock count %s meanwhile takes none of them: they are named until the person removes them', async (status) => {
        await dropped(async () => userEvent.type(await box(/CEM-01/), '97{Enter}'), offline);
        const mock = open({ [AT]: reply(200, countView({ status, canCount: false, canPost: false, canCancel: false })), [LINES]: saves });
        const told = (await screen.findByText(/did not reach the server/)).closest('[role=alert]')!;
        expect(told).toHaveTextContent(/CEM-01.*97 bag/);
        expect(sent(mock)).toEqual([]);
        expect(keys()).toHaveLength(1);
        await userEvent.click(button('Remove them from this device'));
        expect(screen.queryByText(/did not reach the server/)).toBeNull();
        expect(keys()).toEqual([]);
      });

      it.each([['the same', '12', 0], ['another', '125', 1]])('closed meanwhile, a count that had arrived is not said to be lost, but %s number typed after it is', async (_which, last, named) => {
        await dropped(async () => {
          await userEvent.type(await box(/CEM-01/), '12{Enter}');
          if (last !== '12') await userEvent.type(await box(/CEM-01/), `${last}{Enter}`, { initialSelectionStart: 0, initialSelectionEnd: 2 });
        }, () => new Promise<Reply>(() => undefined));
        open({ [AT]: reply(200, countView({ lines: [own('12'), SAND], status: 'POSTED', canCount: false, canPost: false, canCancel: false })) });
        await screen.findByText('Posted');
        expect(screen.queryAllByText(/did not reach the server/)).toHaveLength(named);
        expect(keys()).toHaveLength(named);
      });

      it('two numbers left half typed each go on where they were left, the last one with the focus', async () => {
        const half = (text: string, at: number) => ({ text, at, onPaper: false, version: 0, half: true });
        localStorage.setItem(`raseed.count.u.${COUNT}.x`, JSON.stringify({ drafts: { l1: half('1', 1_000), l2: half('4', 2_000) }, sent: [] }));
        const mock = open({ [LINES]: saves });
        const sand = await box(/SND-01/);
        expect(sand).toHaveFocus();
        await userEvent.keyboard('0');
        // Another app takes over and gives back.
        fireEvent.blur(sand);
        fireEvent.focus(sand);
        await userEvent.tab();
        const cement = await box(/CEM-01/);
        act(() => cement.focus());
        await userEvent.keyboard('2{Enter}');
        await waitFor(() => expect(sent(mock).flat()).toEqual([{ lineId: 'l2', version: 0, countedQty: '40' }, { lineId: 'l1', version: 0, countedQty: '12' }]));
      });

      it('a number that came back begins anew once its box was left and entered again, like any other', async () => {
        await dropped(async () => userEvent.type(await box(/CEM-01/), '40'));
        const mock = open({ [LINES]: saves });
        const cement = await box<HTMLInputElement>(/CEM-01/);
        expect(cement).toHaveFocus();
        await userEvent.click(await box(/SND-01/));
        await userEvent.keyboard('7{Enter}');
        await userEvent.click(cement);
        expect([cement.selectionStart, cement.selectionEnd]).toEqual([0, 2]);
        await userEvent.keyboard('15{Enter}');
        await waitFor(() => expect(sent(mock).flat()).toEqual([{ lineId: 'l2', version: 0, countedQty: '7' }, { lineId: 'l1', version: 0, countedQty: '15' }]));
      });

      describe('a paper sheet', () => {
        const PAPER = { name: /typing in a paper sheet/ };
        const when = () => screen.getByLabelText<HTMLInputElement>(/^When/);
        const AGAIN = /You were typing in a paper sheet|This sheet is typed in from paper/;
        const remembered = () => localStorage.getItem(`raseed.paper.u.${COUNT}`);
        /** Gives a paper's time, saves one count from it and has the page dropped. */
        async function onPaper() {
          open({ [LINES]: saves });
          await userEvent.click(await screen.findByRole('checkbox', PAPER));
          fireEvent.change(when(), { target: { value: when().min } });
          await userEvent.type(await box(/CEM-01/), '97{Enter}');
          await screen.findByText('1 of 2 counted');
          expect(screen.queryByText(AGAIN)).toBeNull();
          cleanup();
        }

        it('goes on as one though nothing was waiting, says so, and dates the next count by it', async () => {
          await onPaper();
          const mock = open({ [LINES]: saves });
          const sand = await box(/SND-01/);
          expect(screen.getByRole('checkbox', PAPER)).toBeChecked();
          expect(when().value).toBe(when().min);
          expect(screen.getByText(AGAIN)).toBeInTheDocument();
          await userEvent.type(sand, '40{Enter}');
          await waitFor(() => expect(sentWhole(mock)).toHaveLength(1));
          expect(Date.now() - sentWhole(mock)[0]![0]!.countedAgoMs).toBeLessThan(Date.parse(countView().createdAt) + 120_000);
        });

        it('is left with one press by a person who now counts on the screen, for good', async () => {
          await onPaper();
          open({ [LINES]: saves });
          await userEvent.click(await screen.findByRole('button', { name: 'I am counting on the screen now' }));
          expect(screen.getByRole('checkbox', PAPER)).not.toBeChecked();
          expect(screen.queryByText(AGAIN)).toBeNull();
          expect(remembered()).toBeNull();
          cleanup();
          const mock = open({ [LINES]: saves });
          await userEvent.type(await box(/SND-01/), '40{Enter}');
          expect(screen.getByRole('checkbox', PAPER)).not.toBeChecked();
          await waitFor(() => expect(sentWhole(mock)[0]![0]!.countedAgoMs).toBeLessThan(60_000));
        });

        it('on a later day asks for its time again before anything is typed', async () => {
          await onPaper();
          localStorage.setItem(`raseed.paper.u.${COUNT}`, JSON.stringify({ ...JSON.parse(remembered()!), on: '2026-12-20' }));
          open({ [LINES]: saves });
          expect(await box(/SND-01/)).toBeDisabled();
          expect(when()).toHaveValue('');
          expect(screen.getByText(AGAIN)).toHaveTextContent('Enter when the paper was counted');
          fireEvent.change(when(), { target: { value: when().min } });
          expect(await box(/SND-01/)).toBeEnabled();
          expect(screen.queryByText(AGAIN)).toBeNull();
        });

        /** A number still half typed from before, in cement's box: on the screen, or from a paper of an hour after the start. */
        const HALF_AT = Date.parse(countView().createdAt) + 3_600_000;
        const half = (onPaper: boolean) => localStorage.setItem(`raseed.count.u.${COUNT}.h`, JSON.stringify({ drafts: { l1: { text: '4', at: HALF_AT, onPaper, version: 0, half: true } }, sent: [] }));
        const at = (line: SentLine) => Date.now() - line.countedAgoMs;
        const near = (ms: number, want: number) => expect(Math.abs(ms - want)).toBeLessThan(120_000);

        it('is not ended by an older number left half typed on the screen, which keeps its own moment as it goes on', async () => {
          await onPaper();
          half(false);
          const mock = open({ [LINES]: saves });
          expect(await box(/CEM-01/)).toHaveFocus();
          expect(screen.getByRole('checkbox', PAPER)).toBeChecked();
          expect(when().value).toBe(when().min);
          await userEvent.keyboard('2{Enter}');
          await userEvent.type(await box(/SND-01/), '40{Enter}');
          await waitFor(() => expect(sentWhole(mock).flat()).toHaveLength(2));
          const [cement, sand] = sentWhole(mock).flat();
          expect([cement!.countedQty, sand!.countedQty]).toEqual(['42', '40']);
          near(at(cement!), HALF_AT);
          near(at(sand!), Date.parse(countView().createdAt));
        });

        it('once left for the screen does not come back with a number left half typed from it', async () => {
          half(true);
          const mock = open({ [LINES]: saves });
          expect(await box(/CEM-01/)).toHaveFocus();
          expect(screen.getByRole('checkbox', PAPER)).not.toBeChecked();
          await userEvent.keyboard('2{Enter}');
          await userEvent.type(await box(/SND-01/), '40{Enter}');
          await waitFor(() => expect(sentWhole(mock).flat()).toHaveLength(2));
          near(at(sentWhole(mock).flat()[0]!), HALF_AT);
          near(at(sentWhole(mock).flat()[1]!), Date.now());
        });

        it('takes a number typed anew in the emptied box of a half typed one', async () => {
          await onPaper();
          half(false);
          const mock = open({ [LINES]: saves });
          expect(await box(/CEM-01/)).toHaveFocus();
          await userEvent.keyboard('{Backspace}97{Enter}');
          await waitFor(() => expect(sent(mock)).toEqual([[{ lineId: 'l1', version: 0, countedQty: '97' }]]));
          near(at(sentWhole(mock)[0]![0]!), Date.parse(countView().createdAt));
        });

        it('on a later day asks for its time also with a number left half typed, and stays at the question', async () => {
          half(true);
          localStorage.setItem(`raseed.paper.u.${COUNT}`, JSON.stringify({ at: HALF_AT, on: '2026-12-20' }));
          // Another count waited too, and is sent as the sheet opens: that does not lead away from the question either.
          const kept = JSON.parse(localStorage.getItem(`raseed.count.u.${COUNT}.h`)!) as { drafts: Record<string, unknown> };
          localStorage.setItem(`raseed.count.u.${COUNT}.h`, JSON.stringify({ ...kept, drafts: { ...kept.drafts, l2: { text: '8', at: HALF_AT, onPaper: true, version: 0 } } }));
          const into = vi.fn();
          Element.prototype.scrollIntoView = into;
          try {
            open({ [LINES]: saves });
            expect(await box(/CEM-01/)).toBeDisabled();
            await screen.findByText('1 of 2 counted');
            await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
            expect(into).not.toHaveBeenCalled();
          } finally {
            Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
          }
          expect(await box(/CEM-01/)).toHaveValue('4');
          expect(when()).toHaveValue('');
          expect(JSON.parse(remembered()!)).toMatchObject({ on: '2026-12-20' });
        });

        it('typed in further, is remembered again though another tab went over to the screen', async () => {
          open({ [LINES]: saves });
          await userEvent.click(await screen.findByRole('checkbox', PAPER));
          fireEvent.change(when(), { target: { value: when().min } });
          localStorage.removeItem(`raseed.paper.u.${COUNT}`);
          await userEvent.type(await box(/CEM-01/), '9');
          expect(JSON.parse(remembered()!).at).toBe(Date.parse(countView().createdAt));
        });

        it('belongs to its stock count alone, and ends with it', async () => {
          const OTHER = 'c0000000-0000-4000-8000-000000000002';
          stubApi({ '/auth/refresh': countSession('STORES_MANAGER'), [AT]: reply(200, countView()), [`/stock-counts/${OTHER}`]: reply(200, countView({ id: OTHER })) });
          const router = createMemoryRouter([{ path: '/stock-counts/:id', element: <StockCountDetail /> }], { initialEntries: [AT] });
          render(<AuthProvider><SignedIn><RouterProvider router={router} /></SignedIn></AuthProvider>);
          await userEvent.click(await screen.findByRole('checkbox', PAPER));
          expect(remembered()).not.toBeNull();
          await act(() => router.navigate(`/stock-counts/${OTHER}`));
          expect(await screen.findByRole('checkbox', PAPER)).not.toBeChecked();
          cleanup();
          open({ [AT]: reply(200, countView({ status: 'POSTED', canCount: false, canPost: false, canCancel: false })) });
          await screen.findByText('Posted');
          expect(remembered()).toBeNull();
        });

        it.each(['{', 'null', '5', '{"on":"2026-12-20"}', '{"on":"2026-12-20","at":9e99}'])('storage that holds %s opens as a screen count', async (bad) => {
          localStorage.setItem(`raseed.paper.u.${COUNT}`, bad);
          open({ [LINES]: saves });
          expect(await box(/CEM-01/)).toBeEnabled();
          expect(screen.getByRole('checkbox', PAPER)).not.toBeChecked();
        });
      });

      it('one refused on a line beyond the first hundred is brought to the person; gone from sight, the sheet still says it waits', async () => {
        const lines = Array.from({ length: 120 }, (_, i) => countLine(i + 1, `ITM-${i + 1}`, `Item ${i + 1}`));
        const theirs = countedLine(lines[109]!, '40', 'Otieno');
        localStorage.setItem(`raseed.count.u.${COUNT}.x`, JSON.stringify({ drafts: { l110: { text: '20', at: 1_000, onPaper: false, version: 0 } }, sent: [] }));
        const into = vi.fn(function (this: Element) { return this.querySelector('input')?.id; });
        Element.prototype.scrollIntoView = into;
        try {
          open({ [AT]: reply(200, countView({ lines, canPost: false })), [LINES]: reply(409, { code: 'STALE_WRITE', details: { current: [theirs] } }) }, 'STOREKEEPER');
          expect(await screen.findByText(/counted .*40.* here meanwhile/)).toBeInTheDocument();
          await waitFor(() => expect(document.getElementById('count-l110')).toHaveFocus());
          expect(into.mock.results.at(-1)!.value).toBe('count-l110');
          expect(screen.queryByText(/not among the lines shown/)).toBeNull();
          await userEvent.type(screen.getByRole('searchbox'), 'ITM-7');
          expect(screen.getByText(/not among the lines shown: 1/)).toBeInTheDocument();
          await userEvent.click(button('Show the first one'));
          expect(document.getElementById('count-l110')).toHaveFocus();
        } finally {
          Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
        }
      });

      it('a person who has begun on another line is not taken away from it by one that is refused', async () => {
        await dropped(async () => userEvent.type(await box(/CEM-01/), '97{Enter}'), offline);
        const slow = deferred<Reply>();
        open({ [LINES]: () => slow.promise });
        const sand = await box(/SND-01/);
        await userEvent.click(sand);
        await act(async () => slow.resolve(reply(409, { code: 'STALE_WRITE', details: { current: [countedLine(CEMENT, '90', 'Otieno')] } })));
        await screen.findByText(/counted .*90.* here meanwhile/);
        expect(sand).toHaveFocus();
      });

      it('nor is one who has only scrolled or ticked a box, which leave the focus where it was', async () => {
        await dropped(async () => userEvent.type(await box(/CEM-01/), '97{Enter}'), offline);
        const slow = deferred<Reply>();
        open({ [LINES]: () => slow.promise });
        await box(/CEM-01/);
        fireEvent.pointerDown(document.body);
        await act(async () => slow.resolve(reply(409, { code: 'STALE_WRITE', details: { current: [countedLine(CEMENT, '90', 'Otieno')] } })));
        await screen.findByText(/counted .*90.* here meanwhile/);
        expect(document.body).toHaveFocus();
      });

      it('a person whose role changed is told that they cannot save here now, not that the stock count is closed', async () => {
        await dropped(async () => userEvent.type(await box(/CEM-01/), '97{Enter}'), offline);
        open({ [AT]: reply(200, countView({ canCount: false, canPost: false, canCancel: false })) }, 'ACCOUNTANT');
        expect((await screen.findByText(/you cannot save counts in this stock count now/)).closest('[role=alert]')).toHaveTextContent(/CEM-01.*97 bag/);
        expect(screen.queryByText(/takes no more/)).toBeNull();
      });

      it.each([[403, 'FORBIDDEN', 1], [500, 'INTERNAL', 0]])('a stock count that answers %i names how many wait for it: %s', async (status, code, told) => {
        await dropped(async () => userEvent.type(await box(/CEM-01/), '97{Enter}'), offline);
        open({ [AT]: reply(status, { code }) });
        await screen.findByRole('button', { name: 'Retry' });
        expect(screen.queryAllByText(/a stock count you cannot open now: 1/)).toHaveLength(told);
        if (told === 0) return;
        await userEvent.click(button('Remove them from this device'));
        expect(screen.queryByText(/cannot open now/)).toBeNull();
        expect(keys()).toEqual([]);
      });

      it('another user of the phone sees nothing of them, and they wait for their own', async () => {
        await dropped(async () => userEvent.type(await box(/CEM-01/), '97{Enter}'), offline);
        const other = open({
          '/auth/refresh': reply(200, { accessToken: 't', user: { id: 'u2', name: 'Amina', role: 'STORES_MANAGER', locale: 'en', homeProjectId: 'p1' }, company: { id: 'c', name: 'Co', defaultLocale: 'en', timezone: 'Africa/Nairobi' } }),
          [LINES]: saves,
        });
        expect(await box(/CEM-01/)).toHaveValue('');
        expect(screen.queryByText('Not saved yet')).toBeNull();
        expect(sent(other)).toEqual([]);
        cleanup();
        const mock = open({ [LINES]: saves });
        await waitFor(() => expect(sent(mock)).toEqual([[{ lineId: 'l1', version: 0, countedQty: '97' }]]));
      });

      /** A lock is held until its work ends, or its page does. */
      function webLocks() {
        const held = new Map<string, Promise<unknown>>();
        const request = async (name: string, { signal }: { signal?: AbortSignal }, work: () => Promise<unknown>) => {
          while (held.has(name)) await Promise.race([held.get(name), new Promise((_, no) => { signal?.addEventListener('abort', () => no(new DOMException('', 'AbortError'))); })]);
          const done = work().finally(() => held.delete(name));
          held.set(name, done);
          return done;
        };
        Object.defineProperty(navigator, 'locks', { value: { request }, configurable: true });
        return { held, request };
      }

      it('a tab that opens at the same moment never gets the key of counts just taken over', async () => {
        localStorage.setItem(`raseed.count.u.${COUNT}.x`, JSON.stringify({ drafts: { l1: { text: '97', at: 1_000, onPaper: false, version: 0 } }, sent: [] }));
        const { held, request } = webLocks();
        const robbed = vi.fn(() => Promise.resolve());
        const real = Storage.prototype.setItem;
        // The other tab asks for the new key as soon as it is there.
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function setItem(this: Storage, key: string, value: string) {
          const first = key.startsWith('raseed.count.') && localStorage.getItem(key) === null;
          real.call(this, key, value);
          if (first) void request(key, {}, robbed);
        });
        try {
          open({ [LINES]: offline });
          await screen.findByText('Not saved yet');
          await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
          expect(keys()).toHaveLength(1);
          expect(held.has(keys()[0]!)).toBe(true);
          expect(robbed).not.toHaveBeenCalled();
          cleanup();
          // The page is gone: now it may.
          await waitFor(() => expect(robbed).toHaveBeenCalledTimes(1));
        } finally {
          Reflect.deleteProperty(navigator, 'locks');
        }
      });

      it('a second tab leaves the counts of the first one alone, until that one is gone', async () => {
        const { held } = webLocks();
        try {
          const first = open({ [LINES]: offline });
          await userEvent.type(await box(/CEM-01/), '97{Enter}');
          await screen.findByText('Not saved yet');
          const [key] = keys();
          const text = localStorage.getItem(key!)!;
          expect(held.has(key!)).toBe(true);
          const second = open({ [LINES]: saves });
          await waitFor(() => expect(document.querySelectorAll('#count-l1')).toHaveLength(2));
          await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
          expect(sent(second)).toEqual([]);
          expect(localStorage.getItem(key!)).toBe(text);
          expect(sent(first)).toHaveLength(1);
          cleanup();
          await waitFor(() => expect(held.size).toBe(0));
          const third = open({ [LINES]: saves });
          await waitFor(() => expect(sent(third)).toEqual([[{ lineId: 'l1', version: 0, countedQty: '97' }]]));
        } finally {
          Reflect.deleteProperty(navigator, 'locks');
        }
      });

      it.each(['{', 'null', '[]', '5', '{"drafts":{"l1":{"text":"9"}},"sent":[]}', '{"drafts":{"l1":{"text":"9","at":9e99,"onPaper":true,"version":1}}}', '{"drafts":{},"sent":7}'])('storage that holds %s opens as an empty sheet', async (bad) => {
        localStorage.setItem(`raseed.count.u.${COUNT}.x`, bad);
        const mock = open({ [LINES]: saves });
        await userEvent.type(await box(/CEM-01/), '97{Enter}');
        await waitFor(() => expect(sent(mock)).toEqual([[{ lineId: 'l1', version: 0, countedQty: '97' }]]));
      });

      it('full or blocked storage leaves the sheet as usable as before, and brings back no older number', async () => {
        open({ [LINES]: offline });
        await userEvent.type(await box(/CEM-01/), '5{Enter}');
        await screen.findByText('Not saved yet');
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
        await userEvent.type(await box(/CEM-01/), '57{Enter}');
        expect(await box(/CEM-01/)).toHaveValue('57');
        expect(screen.getAllByText('Not saved yet')).toHaveLength(1);
        expect(keys()).toEqual([]);
        cleanup();
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
        vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
        const mock = open({ [LINES]: saves });
        await userEvent.type(await box(/SND-01/), '40{Enter}');
        await waitFor(() => expect(sent(mock)).toEqual([[{ lineId: 'l2', version: 0, countedQty: '40' }]]));
      });

      it('what the person leaves behind knowingly does not come back, though its save is answered after that', async () => {
        const slow = deferred<Reply>();
        stubApi({ '/auth/refresh': countSession('STORES_MANAGER'), [AT]: reply(200, countView()), [LINES]: () => slow.promise });
        const router = createMemoryRouter([
          { path: '/stock-counts/:id', element: <><Link to="/away">Away</Link><StockCountDetail /></> },
          { path: '/away', element: <p>Gone</p> },
        ], { initialEntries: [AT] });
        render(<AuthProvider><SignedIn><RouterProvider router={router} /></SignedIn></AuthProvider>);
        await userEvent.type(await box(/CEM-01/), '97{Enter}');
        await userEvent.type(await box(/SND-01/), '1');
        await userEvent.click(screen.getByRole('link', { name: 'Away' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Leave without saving' }, { timeout: 5_000 }));
        expect(await screen.findByText('Gone')).toBeInTheDocument();
        await act(async () => slow.resolve(reply(500, { code: 'INTERNAL' })));
        expect(keys()).toEqual([]);
      });
    });

    it('a box saved by Review, and left while another app was in front, is entered anew', async () => {
      const mock = open({ [LINES]: saves });
      const sand = await box(/SND-01/);
      await userEvent.type(sand, '2,5{Enter}');
      const cement = await box(/CEM-01/);
      await userEvent.type(cement, '5');
      fireEvent.blur(cement);
      // A browser moves the focus in a page that does not have it without telling the box it leaves.
      document.addEventListener('focusout', (event) => event.stopImmediatePropagation(), { capture: true, once: true });
      fireEvent.click(button('Review'));
      await waitFor(() => expect(sand).toHaveFocus());
      expect(sent(mock)).toEqual([[{ lineId: 'l1', version: 0, countedQty: '5' }]]);
      await userEvent.click(cement);
      await userEvent.keyboard('5');
      expect(cement).toHaveValue('5');
    });

    it('a press that comes back from another app to an untouched box does not count as the second one', async () => {
      open({ [AT]: reply(200, countView({ lines: [countedLine(CEMENT, '5'), SAND] })), [LINES]: saves });
      const cement = await box(/CEM-01/);
      await userEvent.click(cement);
      fireEvent.blur(cement);
      expect(screen.queryByText('Not saved yet')).toBeNull();
      fireEvent.focus(cement);
      await userEvent.click(cement);
      await userEvent.keyboard('5');
      expect(cement).toHaveValue('5');
    });

    it('a count cancelled by someone else while it is typed in leaves nothing to save', async () => {
      let reads = 0;
      const lines = [countedLine(CEMENT, '5', 'Otieno'), SAND];
      open({
        [AT]: () => reply(200, ++reads === 1 ? countView({ lines }) : countView({ lines, status: 'CANCELLED', canCount: false, canPost: false, canCancel: false })),
        [LINES]: reply(409, { code: 'STOCK_COUNT_CLOSED', details: { status: 'CANCELLED' } }),
      });
      await userEvent.type(await box(/CEM-01/), '51{Enter}');
      expect(await screen.findByText('Cancelled')).toBeInTheDocument();
      expect(screen.queryByText('Not saved yet')).toBeNull();
      expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull();
      expect(screen.getByText(/^Counted by .*Otieno/)).toBeInTheDocument();
      expect(screen.getAllByText(/already posted or cancelled/)).toHaveLength(1);
    });

    it('a count that failed is marked, goes with the next one that is saved, and keeps its own moment', async () => {
      let down = true;
      const mock = open({ [LINES]: (init) => { if (down) throw new TypeError('offline'); return saves(init); } });
      const cement = await box(/CEM-01/);
      await userEvent.type(cement, '97{Enter}');
      expect(await screen.findByText('Not saved yet')).toBeInTheDocument();
      down = false;
      later(600_000);
      await userEvent.type(await box(/SND-01/), '40');
      await userEvent.tab();
      await waitFor(() => expect(screen.queryByText('Not saved yet')).toBeNull());
      expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull();
      const [first, second] = sentWhole(mock).at(-1)!;
      expect(first).toMatchObject({ lineId: 'l1', countedQty: '97' });
      expect(first!.countedAgoMs).toBeGreaterThanOrEqual(600_000);
      expect(second).toMatchObject({ lineId: 'l2', countedQty: '40', countedAgoMs: 0 });
    });

    it('what failed is sent when the connection returns, but not a box still being typed in', async () => {
      let down = true;
      const mock = open({ [LINES]: (init) => { if (down) throw new TypeError('offline'); return saves(init); } });
      await userEvent.type(await box(/CEM-01/), '97{Enter}');
      await screen.findByText('Not saved yet');
      await userEvent.type(await box(/SND-01/), '4');
      down = false;
      fireEvent(window, new Event('online'));
      await waitFor(() => expect(sent(mock).at(-1)).toEqual([{ lineId: 'l1', version: 0, countedQty: '97' }]));
      expect(await screen.findByText('1 of 2 counted')).toBeInTheDocument();
      await userEvent.type(await box(/SND-01/), '0');
      await userEvent.tab();
      await waitFor(() => expect(sent(mock).at(-1)).toEqual([{ lineId: 'l2', version: 0, countedQty: '40' }]));
      expect(await screen.findByText('2 of 2 counted')).toBeInTheDocument();
      expect(screen.queryByText('Not saved yet')).toBeNull();
    });

    it('a box being typed in is left out of the save of another line: half a number is not a count', async () => {
      const slow = deferred<Reply>();
      let calls = 0;
      const mock = open({ [LINES]: (init) => (++calls === 1 ? slow.promise : saves(init)) });
      const cement = await box(/CEM-01/);
      await userEvent.type(cement, '9');
      await userEvent.tab();
      await userEvent.type(await box(/SND-01/), '40');
      await userEvent.tab();
      await userEvent.type(cement, '7');
      slow.resolve(reply(200, { serverTime: new Date().toISOString(), lines: [countedLine(CEMENT, '9', 'Saif')] }));
      expect(await screen.findByText('2 of 2 counted')).toBeInTheDocument();
      expect(sent(mock)[1]).toEqual([{ lineId: 'l2', version: 0, countedQty: '40' }]);
      await userEvent.type(cement, '5');
      await userEvent.tab();
      await waitFor(() => expect(sent(mock)[2]).toEqual([{ lineId: 'l1', version: 1, countedQty: '75' }]));
    });

    it('a phone put down with its box still active sends what failed before when the connection returns, and says the number in the box is not saved', async () => {
      let down = true;
      const mock = open({ [LINES]: (init) => { if (down) throw new TypeError('offline'); return saves(init); } });
      await userEvent.type(await box(/CEM-01/), '97{Enter}');
      await screen.findByText('Not saved yet');
      const sand = await box(/SND-01/);
      await userEvent.type(sand, '40');
      // The screen goes dark: the box is told, and stays the page's active element.
      fireEvent.blur(sand);
      expect(sand).toHaveFocus();
      down = false;
      fireEvent(window, new Event('online'));
      await waitFor(() => expect(sent(mock).at(-1)).toEqual([{ lineId: 'l1', version: 0, countedQty: '97' }]));
      expect(await screen.findByText('1 of 2 counted')).toBeInTheDocument();
      expect(screen.getAllByText('Not saved yet')).toHaveLength(1);
    });

    it('a count refused because too many requests came at once is sent again by itself', async () => {
      let refused = true;
      const mock = open({ [LINES]: (init) => (refused ? reply(429, { code: 'RATE_LIMITED' }) : saves(init)) });
      await userEvent.type(await box(/CEM-01/), '97');
      await userEvent.tab();
      await screen.findByText('Not saved yet');
      refused = false;
      fireEvent(window, new Event('online'));
      expect(await screen.findByText('1 of 2 counted')).toBeInTheDocument();
      expect(sent(mock)).toHaveLength(2);
    });

    it('a refused count that is taken back leaves no failure behind for the next one', async () => {
      open({ [LINES]: reply(429, { code: 'RATE_LIMITED' }) });
      const cement = await box(/CEM-01/);
      await userEvent.type(cement, '97');
      await userEvent.tab();
      await screen.findByText('Not saved yet');
      await userEvent.clear(cement);
      await userEvent.tab();
      await userEvent.type(await box(/SND-01/), '4');
      expect(screen.queryByText('Not saved yet')).toBeNull();
    });

    it('a save that gets no answer is given up, so that its line says it is not saved', async () => {
      open({ [LINES]: (init) => new Promise<Reply>((_, no) => { init.signal?.addEventListener('abort', () => no(new TypeError('aborted'))); }) });
      const cement = await box(/CEM-01/);
      await userEvent.type(cement, '97');
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        act(() => cement.blur());
        await act(() => vi.advanceTimersByTimeAsync(60_000));
      } finally {
        vi.useRealTimers();
      }
      expect(await screen.findByText('Not saved yet')).toBeInTheDocument();
    });

    it('a paper time just before the clocks change is read in the offset of its own side', async () => {
      const mock = open({ [AT]: reply(200, countView({ createdAt: '2026-03-28T10:00:00.000Z' })), [LINES]: saves }, 'STORES_MANAGER', 'Europe/Berlin');
      const cement = await box(/CEM-01/);
      await userEvent.click(screen.getByRole('checkbox', { name: 'I am typing in a paper sheet' }));
      // Half an hour before 02:00 becomes 03:00.
      fireEvent.change(screen.getByLabelText('When the paper was counted'), { target: { value: '2026-03-29T01:30' } });
      await userEvent.type(cement, '97');
      await userEvent.tab();
      await waitFor(() => expect(sentWhole(mock)).toHaveLength(1));
      const counted = Date.now() - sentWhole(mock)[0]![0]!.countedAgoMs;
      expect(Math.abs(counted - Date.parse('2026-03-29T00:30:00.000Z'))).toBeLessThan(5_000);
    });

    it('a paper sheet asks when it was counted before any count is typed, and each count is dated then', async () => {
      const mock = open({ [AT]: reply(200, countView({ createdAt: '2026-12-20T08:00:30.000Z' })), [LINES]: saves });
      const cement = await box(/CEM-01/);
      await userEvent.click(screen.getByRole('checkbox', { name: 'I am typing in a paper sheet' }));
      expect(cement).toBeDisabled();
      const when = screen.getByLabelText('When the paper was counted');
      fireEvent.change(when, { target: { value: '2026-12-20T10:59' } });
      expect(screen.getByText(/between the start of this count and now/)).toBeInTheDocument();
      expect(cement).toBeDisabled();
      // The minute the count was started in, in the company's zone (08:00 UTC).
      fireEvent.change(when, { target: { value: '2026-12-20T11:00' } });
      expect(screen.queryByText(/between the start of this count and now/)).toBeNull();
      await userEvent.type(cement, '97');
      await userEvent.tab();
      await waitFor(() => expect(sentWhole(mock)).toHaveLength(1));
      const counted = Date.now() - sentWhole(mock)[0]![0]!.countedAgoMs;
      expect(Math.abs(counted - Date.parse('2026-12-20T08:00:00.000Z'))).toBeLessThan(5_000);
      await userEvent.click(screen.getByRole('checkbox', { name: 'I am typing in a paper sheet' }));
      await userEvent.type(await box(/SND-01/), '40');
      await userEvent.tab();
      await waitFor(() => expect(sentWhole(mock)).toHaveLength(2));
      expect(sentWhole(mock)[1]![0]!.countedAgoMs).toBeLessThan(5_000);
    });

    it('a paper count is dated to the time given, whatever the screen learns of the clocks before it is sent', async () => {
      const slow = deferred<Reply>();
      const inServerTime = (apart: number) => new Date(Date.now() + apart).toISOString();
      const mock = open({
        [AT]: () => reply(200, countView({ createdAt: '2026-12-20T07:00:00.000Z', serverTime: inServerTime(7_000) })),
        [LINES]: (init) => (sentWhole(mock).length === 1 ? slow.promise : saves(init)),
      });
      const cement = await box(/CEM-01/);
      await userEvent.click(screen.getByRole('checkbox', { name: 'I am typing in a paper sheet' }));
      fireEvent.change(screen.getByLabelText('When the paper was counted'), { target: { value: '2026-12-20T11:00' } });
      await userEvent.type(cement, '97{Enter}40');
      slow.resolve(reply(200, { serverTime: inServerTime(3_000), lines: [own('97')] }));
      expect(await screen.findByText('1 of 2 counted')).toBeInTheDocument();
      await userEvent.keyboard('{Enter}');
      await waitFor(() => expect(sentWhole(mock)).toHaveLength(2));
      for (const call of callsTo(mock, LINES)) {
        const { sentAt, lines } = bodyOf(call) as unknown as { sentAt: string; lines: SentLine[] };
        expect(Date.parse(sentAt) - lines[0]!.countedAgoMs).toBe(Date.parse('2026-12-20T08:00:00.000Z'));
      }
    });

    it('the same number someone else counted earlier is saved again, for its time', async () => {
      const mock = open({ [LINES]: (init) => (sentWhole(mock).length === 1 ? reply(409, { code: 'STALE_WRITE', details: { current: [countedLine(CEMENT, '97', 'Otieno')] } }) : saves(init)) });
      await userEvent.type(await box(/CEM-01/), '97');
      await userEvent.tab();
      await waitFor(() => expect(sent(mock)).toEqual([[{ lineId: 'l1', version: 0, countedQty: '97' }], [{ lineId: 'l1', version: 1, countedQty: '97' }]]));
      expect(screen.queryByRole('button', { name: 'Save mine' })).toBeNull();
    });

    it('leaving a box untouched saves nothing, and what is not a count is not sent', async () => {
      const mock = open({ [LINES]: saves });
      const cement = await box(/CEM-01/);
      await userEvent.click(cement);
      await userEvent.tab();
      await userEvent.type(cement, '1.2345');
      await userEvent.tab();
      expect(await screen.findByText(/Enter zero or more/)).toBeInTheDocument();
      expect(cement).toHaveAttribute('aria-invalid', 'true');
      expect(sent(mock)).toEqual([]);
    });

    it('two saves go one after the other, and text typed during a save is kept', async () => {
      const slow = deferred<Reply>();
      let calls = 0;
      const mock = open({ [LINES]: (init) => (++calls === 1 ? slow.promise : saves(init)) });
      const cement = await box(/CEM-01/);
      await userEvent.type(cement, '9');
      await userEvent.tab();
      await waitFor(() => expect(calls).toBe(1));
      await userEvent.type(cement, '97');
      await userEvent.tab();
      expect(calls).toBe(1);
      slow.resolve(reply(200, { serverTime: new Date().toISOString(), lines: [countedLine(CEMENT, '9', 'Saif')] }));
      await waitFor(() => expect(sent(mock)).toHaveLength(2));
      expect(sent(mock)[1]).toEqual([{ lineId: 'l1', version: 1, countedQty: '97' }]);
      await waitFor(() => expect(cement).toHaveValue('97'));
    });

    it('a save that fails keeps what was typed, warns before the page is left, and is sent again on request', async () => {
      let down = true;
      const mock = open({ [LINES]: (init) => (down ? reply(500, { code: 'INTERNAL' }) : saves(init)) });
      const leaves = () => {
        const event = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(event);
        return !event.defaultPrevented;
      };
      const cement = await box(/CEM-01/);
      expect(leaves()).toBe(true);
      await userEvent.type(cement, '97');
      await userEvent.tab();
      const retry = await screen.findByRole('button', { name: 'Save 1 count' });
      expect(cement).toHaveValue('97');
      expect(leaves()).toBe(false);
      down = false;
      await userEvent.click(retry);
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Save 1 count' })).toBeNull());
      expect(sent(mock)).toHaveLength(2);
      expect(leaves()).toBe(true);
    });

    it('a line someone else counted meanwhile shows theirs and asks: save mine, or keep theirs', async () => {
      const theirs = countedLine(CEMENT, '90', 'Otieno');
      let calls = 0;
      const mock = open({ [LINES]: (init) => (++calls % 2 === 1 ? reply(409, { code: 'STALE_WRITE', details: { current: [calls === 1 ? theirs : { ...theirs, version: 3, countedQty: '91' }] } }) : saves(init)) });
      const cement = await box(/CEM-01/);
      await userEvent.type(cement, '97');
      await userEvent.tab();
      expect(await screen.findByText(/counted .*90.* here meanwhile/)).toHaveTextContent('Otieno');
      expect(cement).toHaveValue('97');
      // Passing through the box again does not save over theirs.
      await userEvent.click(cement);
      await userEvent.tab();
      expect(calls).toBe(1);
      await userEvent.click(button('Save mine'));
      await waitFor(() => expect(sent(mock)[1]).toEqual([{ lineId: 'l1', version: 1, countedQty: '97' }]));

      await waitFor(() => expect(screen.queryByText(/here meanwhile/)).toBeNull());
      await userEvent.clear(cement);
      await userEvent.type(cement, '80');
      await userEvent.tab();
      await userEvent.click(await screen.findByRole('button', { name: 'Keep theirs' }));
      expect(cement).toHaveValue('91');
      expect(calls).toBe(3);
    });

    it('a save that landed though its answer was lost is not a clash', async () => {
      open({ [LINES]: () => reply(409, { code: 'STALE_WRITE', details: { current: [countedLine(CEMENT, '97.000', 'Saif')] } }) });
      await userEvent.type(await box(/CEM-01/), '97');
      await userEvent.tab();
      expect(await screen.findByText('1 of 2 counted')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Save mine' })).toBeNull();
    });

    it('finds an item by either name, and shows only what is not counted without dropping a line being counted', async () => {
      open({ [AT]: reply(200, countView({ lines: [countedLine(CEMENT, '97'), SAND, countLine(3, 'PNT-01', 'Paint')] })), [LINES]: saves });
      await box(/CEM-01/);
      await userEvent.type(screen.getByLabelText('Find an item'), 'sand');
      expect(screen.queryByText('CEM-01')).toBeNull();
      expect(screen.getByText('SND-01')).toBeInTheDocument();
      await userEvent.clear(screen.getByLabelText('Find an item'));
      await userEvent.click(screen.getByRole('checkbox', { name: 'Only what is not counted yet' }));
      expect(screen.queryByText('CEM-01')).toBeNull();
      await userEvent.type(await box(/SND-01/), '40');
      await userEvent.tab();
      expect(await screen.findByText('2 of 3 counted')).toBeInTheDocument();
      expect(screen.getByText('SND-01')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('checkbox', { name: 'Only what is not counted yet' }));
      await userEvent.click(screen.getByRole('checkbox', { name: 'Only what is not counted yet' }));
      expect(screen.queryByText('SND-01')).toBeNull();
    });

    it('draws a long sheet a hundred lines at a time', async () => {
      const lines = Array.from({ length: 150 }, (_, i) => countLine(i + 10, `X-${i + 10}`, `Item ${i + 10}`));
      open({ [AT]: reply(200, countView({ lines })) });
      await screen.findByText('X-10');
      expect(screen.queryByText('X-159')).toBeNull();
      fireEvent.click(button('Show more'));
      expect(screen.getByText('X-159')).toBeInTheDocument();
    });

    it('a reader sees the counts, and no box, review or cancel', async () => {
      open({ [AT]: reply(200, countView({ lines: [countedLine(CEMENT, '97'), SAND], canCount: false, canPost: false, canCancel: false })) }, 'ACCOUNTANT');
      expect(await screen.findByText('Not counted')).toBeInTheDocument();
      expect(screen.getByText(/^97/)).toBeInTheDocument();
      expect(screen.queryByRole('textbox')).toBeNull();
      for (const name of ['Review', 'Cancel count', 'Add an item']) expect(screen.queryByRole('button', { name })).toBeNull();
    });

    it('an archived project says that the count can only be cancelled', async () => {
      open({ [AT]: reply(200, countView({ canCount: false, canPost: false })) });
      expect(await screen.findByText(/can only be cancelled/)).toBeInTheDocument();
      expect(button('Cancel count')).toBeEnabled();
    });

    it('downloads the blank sheet', async () => {
      const { saved } = spyOnSave();
      open({ [`${AT}/sheet.pdf`]: fileReply('stock-count_Westlands_2026-12-20.pdf') });
      await box(/CEM-01/);
      await userEvent.click(button('Blank sheet (PDF)'));
      await waitFor(() => expect(saved).toEqual(['stock-count_Westlands_2026-12-20.pdf']));
    });
  });

  describe('review and posting', () => {
    const counted = reply(200, countView({ lines: [countedLine(CEMENT, '97'), SAND] }));
    const POSTED = countView({
      status: 'POSTED', closedAt: '2026-12-20T12:00:00.000Z', closedBy: { id: 'u', name: 'Saif' }, canCount: false, canPost: false, canCancel: false,
      lines: [{ ...countedLine(CEMENT, '97'), adjustment: { direction: 'OUT', qty: '3', value: '2400', voided: false } }, SAND],
    });
    const toReview = async () => {
      await box(/CEM-01/);
      await userEvent.click(button('Review'));
      await screen.findByRole('heading', { level: 1, name: 'Review the count' });
    };
    const confirmPost = async () => {
      await userEvent.click(button('Post count'));
      const dialog = screen.getByRole('dialog');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Post count' }));
      return dialog;
    };

    it('shows only the differences, says what posting does, posts the reviewed key and shows the result', async () => {
      const mock = open({ [AT]: counted, [`${AT}/review`]: reply(200, countReview()), [`${AT}/post`]: reply(200, POSTED) });
      await toReview();
      const table = await screen.findByRole('table');
      expect(within(table).getByRole('link', { name: /CEM-01/ })).toHaveAttribute('href', '/items/i1/card?projectId=p1');
      expect(within(table).getByText('-2,400.00')).toBeInTheDocument();
      expect(within(table).queryByText('SND-01')).toBeNull();
      await userEvent.click(screen.getByRole('checkbox', { name: 'Show the items that agree too' }));
      expect(within(table).getByText('SND-01')).toBeInTheDocument();

      await userEvent.click(button('Post count'));
      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveTextContent('This writes 1 adjustment, and the count closes. 1 item was not counted and stays as it is.');
      expect(callsTo(mock, `${AT}/post`)).toHaveLength(0);
      await userEvent.click(within(dialog).getByRole('button', { name: 'Post count' }));
      expect(await screen.findByText('Count posted. The stock now agrees with it.')).toBeInTheDocument();
      expect(bodyOf(callsTo(mock, `${AT}/post`)[0])).toEqual({ reviewKey: 'a'.repeat(64) });
      expect(screen.getByText('Posted')).toBeInTheDocument();
      expect(screen.getByRole('table')).toHaveTextContent('-3');
      expect(screen.queryByRole('button', { name: 'Cancel count' })).toBeNull();
    });

    it('marks an item something was entered for since, even when it agrees', async () => {
      const [, sand] = countReview().lines;
      open({ [AT]: counted, [`${AT}/review`]: reply(200, countReview({ differences: 0, value: '0', lines: [{ ...sand!, enteredSince: true }] })) });
      await toReview();
      expect(await screen.findByText(/entered for this item after it was counted/)).toBeInTheDocument();
      await userEvent.click(button('Post count'));
      expect(screen.getByRole('dialog')).toHaveTextContent('Nothing differs, so no adjustment is written.');
    });

    it('one press on Review saves the box being typed in and opens it', async () => {
      const mock = open({ [AT]: counted, [LINES]: saves, [`${AT}/review`]: reply(200, countReview()) });
      await userEvent.type(await box(/SND-01/), '40');
      await userEvent.click(button('Review'));
      expect(await screen.findByRole('heading', { level: 1, name: 'Review the count' })).toBeInTheDocument();
      expect(sent(mock)).toEqual([[{ lineId: 'l2', version: 0, countedQty: '40' }]]);
    });

    it('back from the review, the sheet is shown once it is read again, and a paper sheet keeps its time', async () => {
      const slow = deferred<Reply>();
      let reads = 0;
      open({ [AT]: () => (++reads === 1 ? counted : slow.promise), [`${AT}/review`]: reply(200, countReview()) });
      await box(/CEM-01/);
      await userEvent.click(screen.getByRole('checkbox', { name: 'I am typing in a paper sheet' }));
      fireEvent.change(screen.getByLabelText('When the paper was counted'), { target: { value: '2026-12-20T11:30' } });
      await toReview();
      await userEvent.click(button('Back to counting'));
      // What is typed before the lines arrive could be undone by them, or go over someone's count unasked.
      expect(screen.queryByRole('textbox')).toBeNull();
      slow.resolve(reply(200, countView({ lines: [countedLine(CEMENT, '97'), countedLine(SAND, '40', 'Otieno')] })));
      expect(await box(/SND-01/)).toHaveValue('40');
      expect(screen.getByLabelText('When the paper was counted')).toHaveValue('2026-12-20T11:30');
    });

    it('a marked item counted again at the same number is saved from the review, which is read again', async () => {
      let reads = 0;
      const [cement, sand] = countReview().lines;
      const mock = open({
        [AT]: counted,
        [LINES]: saves,
        [`${AT}/review`]: () => reply(200, ++reads === 1 ? countReview({ lines: [{ ...cement!, version: 4, enteredSince: true }, sand!] }) : countReview({ differences: 0, value: '0', lines: [{ ...cement!, bookQty: '97', difference: '0', value: '0' }, sand!] })),
      });
      await toReview();
      expect(await screen.findByText('Counted \u20662026-12-20 11:00\u2069')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: /^Counted again: still .*97/ }));
      expect(await screen.findByText(/Every counted item agrees/)).toBeInTheDocument();
      // At the version the review shows: someone counted it after this sheet was read.
      expect(sentWhole(mock)).toEqual([[{ lineId: 'l1', version: 4, countedQty: '97', countedAgoMs: 0 }]]);
    });

    it('counting again after a press that was saved though its answer was lost is no clash', async () => {
      const [cement, sand] = countReview().lines;
      open({
        [AT]: counted,
        [LINES]: () => reply(409, { code: 'STALE_WRITE', details: { current: [{ ...own('97.000'), version: 2 }] } }),
        [`${AT}/review`]: reply(200, countReview({ lines: [{ ...cement!, enteredSince: true }, sand!] })),
      });
      await toReview();
      await userEvent.click(await screen.findByRole('button', { name: /^Counted again: still .*97/ }));
      await waitFor(() => expect(screen.getByRole('button', { name: /^Counted again: still .*97/ })).toBeEnabled());
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('a stock that changed since is read again before it can be posted', async () => {
      let reads = 0;
      const mock = open({
        [AT]: counted,
        [`${AT}/review`]: () => reply(200, ++reads === 1 ? countReview() : countReview({ key: 'b'.repeat(64) })),
        [`${AT}/post`]: () => reply(409, { code: 'STOCK_COUNT_CHANGED' }),
      });
      await toReview();
      await screen.findByRole('table');
      await confirmPost();
      expect(await screen.findByText(/changed since you reviewed it.*figures below are up to date/)).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).toBeNull();
      await confirmPost();
      await waitFor(() => expect(callsTo(mock, `${AT}/post`).map((c) => bodyOf(c).reviewKey)).toEqual(['a'.repeat(64), 'b'.repeat(64)]));
    });

    it('names the items that would fall below zero and what to do', async () => {
      open({
        [AT]: counted,
        [`${AT}/review`]: reply(200, countReview()),
        [`${AT}/post`]: reply(409, { code: 'INSUFFICIENT_STOCK', details: { projectId: 'p1', items: [{ itemId: 'i1', itemCode: 'CEM-01' }] } }),
      });
      await toReview();
      await screen.findByRole('table');
      await confirmPost();
      expect(await screen.findByText(/CEM-01.*Count them again, then post/)).toBeInTheDocument();
    });

    it('does not open the review over a count that could not be saved', async () => {
      open({ [AT]: counted, [LINES]: reply(500, { code: 'INTERNAL' }) });
      await userEvent.type(await box(/SND-01/), '40');
      await userEvent.click(button('Review'));
      expect(await screen.findByRole('button', { name: 'Save 1 count' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1, name: 'Stock count' })).toBeInTheDocument();
    });

    it('a count it cannot save is brought back into view when the search hides it, and the review says why it waits', async () => {
      const mock = open({ [LINES]: saves });
      const cement = await box(/CEM-01/);
      await userEvent.type(cement, '1,5');
      await userEvent.tab();
      await userEvent.type(screen.getByRole('searchbox'), 'SND');
      expect(screen.queryByRole('textbox', { name: /CEM-01/ })).not.toBeInTheDocument();
      await userEvent.click(button('Review'));
      expect(await screen.findByText(/Some counts are not saved/)).toBeInTheDocument();
      expect(await box(/CEM-01/)).toHaveFocus();
      expect(await box(/CEM-01/)).toHaveValue('1,5');
      expect(callsTo(mock, LINES)).toHaveLength(0);
    });

    it('shows the whole line that holds the review back, also when its box has the focus already', async () => {
      open({ [LINES]: saves });
      const cement = await box(/CEM-01/);
      await userEvent.type(cement, '1,5');
      const into = vi.fn(function (this: Element) { return this.contains(cement) && this.tagName; });
      Element.prototype.scrollIntoView = into;
      try {
        // A press on Review leaves the focus in the box.
        await userEvent.click(button('Review'));
        await screen.findByText(/Some counts are not saved/);
        expect(cement).toHaveFocus();
        expect(into.mock.results.map((r) => r.value as unknown)).toEqual(['LI']);
        await userEvent.click(button('Review'));
        await waitFor(() => expect(into).toHaveBeenCalledTimes(2));
      } finally {
        Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
      }
    });

    it('a count someone else posted meanwhile shows its result and why', async () => {
      let reads = 0;
      open({ [AT]: () => (++reads === 1 ? counted : reply(200, POSTED)), [LINES]: reply(409, { code: 'STOCK_COUNT_CLOSED', details: { status: 'POSTED' } }) });
      await userEvent.type(await box(/SND-01/), '40');
      await userEvent.tab();
      expect(await screen.findByText(/already posted or cancelled/)).toBeInTheDocument();
      expect(screen.getByText('Posted')).toBeInTheDocument();
    });

    it('cancels after asking', async () => {
      const mock = open({
        [AT]: counted,
        [`${AT}/cancel`]: reply(200, countView({ status: 'CANCELLED', canCount: false, canPost: false, canCancel: false, closedAt: '2026-12-20T12:00:00.000Z', closedBy: { id: 'u', name: 'Saif' } })),
      });
      await box(/CEM-01/);
      await userEvent.click(button('Cancel count'));
      expect(callsTo(mock, `${AT}/cancel`)).toHaveLength(0);
      await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel count' }));
      expect(await screen.findByText('Cancelled')).toBeInTheDocument();
      expect(screen.queryByRole('textbox')).toBeNull();
    });
  });
});
