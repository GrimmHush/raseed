import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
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

function open(handlers: Parameters<typeof stubApi>[0], role = 'STORES_MANAGER') {
  const mock = stubApi({ '/auth/refresh': countSession(role), [AT]: reply(200, countView()), ...handlers });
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
    lines: lines.map(({ lineId, version, countedQty }): StockCountLine => {
      const line = { ...(lineId === 'l1' ? CEMENT : SAND), version };
      return countedQty === null ? { ...line, version: version + 1 } : countedLine(line, countedQty, 'Saif');
    }),
  });
};
const box = (name: string | RegExp) => screen.findByRole('textbox', { name });
const sent = (mock: ReturnType<typeof stubApi>) => callsTo(mock, LINES).map((call) => bodyOf(call).lines);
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
      await userEvent.type(cement, '7');
      await userEvent.tab();
      expect(calls).toBe(1);
      slow.resolve(reply(200, { lines: [countedLine(CEMENT, '9', 'Saif')] }));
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
