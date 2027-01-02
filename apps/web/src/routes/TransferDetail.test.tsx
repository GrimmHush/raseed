import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { MemoryRouter, Route, RouterProvider, Routes, createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { COMPANY_ZONE, LATE, NAIROBI_DAY, pinProcessTimeZone } from '../test/timeZone';
import { TransferDetail } from './TransferDetail';

const L1 = '55555555-5555-4555-8555-555555555555';
const view = (over: Record<string, unknown> = {}) => ({
  id: 't1', status: 'DISPATCHED', from: { id: 'p1', name: 'Westlands' }, to: { id: 'p2', name: 'Karen' },
  occurredAt: '2026-11-10T09:00:00.000Z', docNo: 'DN-7', note: null, dispatchedBy: { id: 'u', name: 'Saif' },
  receivedAt: null, receivedBy: null, cancelledAt: null, cancelledBy: null, cancelReason: null,
  createdAt: '2026-11-10T09:00:00.000Z', hasDiscrepancy: false, discrepancyValue: '0', canReceive: true, canCancel: true,
  lines: [{
    id: L1, item: { id: 'i1', code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', unit: 'bag' },
    sentQty: '10', receivedQty: null, shortQty: null, shortValue: null,
  }],
  ...over,
});
const received = view({
  status: 'PARTIALLY_RECEIVED', canReceive: false, canCancel: false, hasDiscrepancy: true, discrepancyValue: '80.00',
  receivedAt: '2026-11-12T09:00:00.000Z', receivedBy: { id: 'u', name: 'Saif' },
  lines: [{ ...view().lines[0]!, receivedQty: '6', shortQty: '4', shortValue: '80.00' }],
});
const session = reply(200, {
  accessToken: 't',
  user: { id: 'u', name: 'Saif', role: 'STORES_MANAGER', locale: 'en', homeProjectId: 'p2' },
  company: { id: 'c', name: 'Co', defaultLocale: 'en', timezone: COMPANY_ZONE },
});

function open(handlers: Parameters<typeof stubApi>[0], dataRouter = false) {
  const mock = stubApi({ '/auth/refresh': session, ...handlers });
  if (dataRouter) {
    // M22 Task 5: the leave guard needs a data router.
    const router = createMemoryRouter(
      [
        { path: '/transfers/:id', element: <TransferDetail /> },
        { path: '/transfers', element: <p>transfers list</p> },
      ],
      { initialEntries: ['/transfers/t1'] },
    );
    render(<StrictMode><AuthProvider><RouterProvider router={router} /></AuthProvider></StrictMode>);
    return mock;
  }
  render(
    <StrictMode>
      <AuthProvider>
        <MemoryRouter initialEntries={['/transfers/t1']}>
          <Routes>
            <Route path="/transfers/:id" element={<TransferDetail />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </StrictMode>,
  );
  return mock;
}
const get = (v: unknown) => reply(200, v);

describe('TransferDetail', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('still has its one heading when the transfer cannot be read (M28)', async () => {
    open({ '/transfers/t1': reply(404, { code: 'NOT_FOUND', message: 'Not found' }) });
    expect(await screen.findByRole('heading', { level: 1, name: 'Transfers' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('shows the reference that is printed on its note (D-244)', async () => {
    open({ '/transfers/t1': get(view({ id: '1a2b3c4d-0000-4000-8000-000000000001' })) });
    expect((await screen.findByText('Reference')).nextElementSibling).toHaveTextContent(/^1A2B3C4D$/);
  });

  it('has one page heading', async () => {
    open({ '/transfers/t1': get(view()) });
    await screen.findByLabelText(/Received quantity for/);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('receiving a line short highlights it and shows the short value from the server only after submit', async () => {
    const u = userEvent.setup();
    const mock = open({ '/transfers/t1': get(view()), '/transfers/t1/receive': reply(201, received) });
    const input = await screen.findByLabelText(/Received quantity for/);
    expect(input).toHaveValue('10');
    expect(screen.queryByText('Less than sent')).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: '6' } });
    expect(screen.getByText('Less than sent')).toBeInTheDocument();
    // Nothing is computed client-side: no short value is on the page before the server has answered.
    expect(screen.queryByText('80.00')).not.toBeInTheDocument();
    expect(screen.queryByText(/80/)).not.toBeInTheDocument();

    await u.click(screen.getByRole('button', { name: 'Confirm receipt' }));
    expect((await screen.findAllByText('80.00')).length).toBeGreaterThan(0);
    expect(bodyOf(callsTo(mock, '/transfers/t1/receive')[0]).lines).toEqual([{ lineId: L1, receivedQty: '6' }]);
    expect(screen.queryByRole('button', { name: 'Confirm receipt' })).not.toBeInTheDocument();
  });

  it('refuses a quantity above what was sent without calling the server', async () => {
    const u = userEvent.setup();
    const mock = open({ '/transfers/t1': get(view()), '/transfers/t1/receive': reply(201, received) });
    fireEvent.change(await screen.findByLabelText(/Received quantity for/), { target: { value: '11' } });
    await u.click(screen.getByRole('button', { name: 'Confirm receipt' }));
    expect(await screen.findByText('Enter a quantity, no more than was sent.')).toBeInTheDocument();
    expect(callsTo(mock, '/transfers/t1/receive')).toHaveLength(0);
  });

  it('the receive form is off while it is sent and comes back as it was; Enter in a quantity goes to the button, never sends', async () => {
    const u = userEvent.setup();
    let answer: (r: ReturnType<typeof reply>) => void = () => undefined;
    const mock = open({ '/transfers/t1': get(view()), '/transfers/t1/receive': () => new Promise((resolve) => { answer = resolve; }) });
    const input = await screen.findByLabelText(/Received quantity for/);
    await u.clear(input);
    await u.type(input, '6{Enter}');
    const button = screen.getByRole('button', { name: 'Confirm receipt' });
    expect(button).toHaveFocus();
    expect(callsTo(mock, '/transfers/t1/receive')).toHaveLength(0);

    await u.keyboard('{Enter}');
    await waitFor(() => expect(callsTo(mock, '/transfers/t1/receive')).toHaveLength(1));
    expect(input).toBeDisabled();
    expect(screen.getByLabelText('Date received')).toBeDisabled();
    act(() => (document.activeElement as HTMLElement).blur());
    await act(async () => answer(reply(500, { code: 'INTERNAL' })));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(input).toBeEnabled();
    expect(input).toHaveValue('6');
    expect(button).toHaveFocus();
  });

  it('canReceive false hides the receive form', async () => {
    open({ '/transfers/t1': get(view({ canReceive: false })) });
    expect(await screen.findByText('CEM-01')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm receipt' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Received quantity for/)).not.toBeInTheDocument();
  });

  it('TRANSFER_NOT_IN_TRANSIT renders translated', async () => {
    const u = userEvent.setup();
    open({ '/transfers/t1': get(view()), '/transfers/t1/receive': reply(409, { code: 'TRANSFER_NOT_IN_TRANSIT' }) });
    await screen.findByLabelText(/Received quantity for/);
    await u.click(screen.getByRole('button', { name: 'Confirm receipt' }));
    expect(await screen.findByText('This transfer is no longer in transit. Reload the page to see where it stands.')).toBeInTheDocument();
  });

  it('cancels with a reason from a dialog that survives StrictMode', async () => {
    const u = userEvent.setup();
    const mock = open({
      '/transfers/t1': get(view()),
      '/transfers/t1/cancel': reply(201, view({ status: 'CANCELLED', canReceive: false, canCancel: false, cancelReason: 'wrong site' })),
    });
    await u.click(await screen.findByRole('button', { name: 'Cancel transfer' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('open');
    await u.click(within(dialog).getByRole('button', { name: 'Cancel transfer' }));
    expect(await screen.findByText('Give a reason.')).toBeInTheDocument();
    expect(callsTo(mock, '/transfers/t1/cancel')).toHaveLength(0);
    await u.type(within(dialog).getByLabelText('Reason'), 'wrong site');
    await u.click(within(dialog).getByRole('button', { name: 'Cancel transfer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(bodyOf(callsTo(mock, '/transfers/t1/cancel')[0])).toEqual({ reason: 'wrong site' });
    expect(await screen.findByText('Cancelled')).toBeInTheDocument();
  });

  it('hides cancel when canCancel is false', async () => {
    open({ '/transfers/t1': get(view({ canCancel: false })) });
    await screen.findByText('CEM-01');
    expect(screen.queryByRole('button', { name: 'Cancel transfer' })).not.toBeInTheDocument();
  });
});

describe('TransferDetail: the rest of a short transfer (D-239)', () => {
  const L2 = '66666666-6666-4666-8666-666666666666';
  const line = received.lines[0]!;
  const full = { ...line, id: L2, item: { ...line.item, id: 'i2', code: 'SND-01', nameEn: 'Sand' }, receivedQty: '10', shortQty: '0', shortValue: '0' };
  const short = (over: Record<string, unknown> = {}) => ({ ...received, canReceiveRest: true, lines: [line, full], ...over });
  const REST = '/transfers/t1/receive-rest';
  const qty = () => screen.findByLabelText(/Quantity arrived now/);
  const send = () => userEvent.setup().click(screen.getByRole('button', { name: 'Receive the rest' }));

  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('lists the short lines only, filled with what is missing, and sends what arrived', async () => {
    const done = short({ status: 'RECEIVED', canReceiveRest: false, hasDiscrepancy: false, discrepancyValue: '0', lines: [{ ...line, receivedQty: '10', shortQty: '0', shortValue: '0' }, full] });
    const mock = open({ '/transfers/t1': get(short()), [REST]: reply(201, done) });
    expect(await qty()).toHaveValue('4');
    expect(screen.getAllByLabelText(/Quantity arrived now/)).toHaveLength(1);
    expect(screen.getByText(/^Missing: 4/)).toBeInTheDocument();
    await send();
    expect(await screen.findByText('The stock was received.')).toBeInTheDocument();
    const body = bodyOf(callsTo(mock, REST)[0]);
    expect(body.lines).toEqual([{ lineId: L1, qty: '4', missingQty: '4' }]);
    expect(body.clientCommandId).toEqual(expect.any(String));
    expect(screen.queryByRole('button', { name: 'Receive the rest' })).not.toBeInTheDocument();
  });

  it('after a part, the form starts over on what is still missing', async () => {
    const less = short({ lines: [{ ...line, receivedQty: '7', shortQty: '3', shortValue: '60.00' }, full] });
    open({ '/transfers/t1': get(short()), [REST]: reply(201, less) });
    fireEvent.change(await qty(), { target: { value: '1' } });
    await send();
    await waitFor(() => expect(screen.getByLabelText(/Quantity arrived now/)).toHaveValue('3'));
    expect(screen.getByText('The stock was received.')).toBeInTheDocument();
  });

  it.each([
    ['is refused before it is sent', '99', 'Enter a quantity, no more than is missing.'],
    ['fails', '2', 'Something went wrong. Please try again.'],
  ])('the last part\'s success text goes when the next one %s', async (_name, value, problem) => {
    let sent = 0;
    const less = short({ lines: [{ ...line, receivedQty: '7', shortQty: '3', shortValue: '60.00' }, full] });
    open({ '/transfers/t1': get(short()), [REST]: () => { sent += 1; return sent === 1 ? reply(201, less) : reply(500, { code: 'INTERNAL' }); } });
    fireEvent.change(await qty(), { target: { value: '1' } });
    await send();
    expect(await screen.findByText('The stock was received.')).toBeInTheDocument();
    fireEvent.change(await qty(), { target: { value } });
    await send();
    expect(await screen.findByText(problem)).toBeInTheDocument();
    expect(screen.queryByText('The stock was received.')).not.toBeInTheDocument();
  });

  it('says why there is no form when the destination is archived, and only while something is missing', async () => {
    open({ '/transfers/t1': get(short({ canReceiveRest: false, toArchived: true })) });
    expect(await screen.findByText(/Karen.* is archived\. Once it is restored, the rest can be received here\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Receive the rest' })).not.toBeInTheDocument();
  });

  it('a received transfer says nothing about an archived destination', async () => {
    open({ '/transfers/t1': get(short({ status: 'RECEIVED', canReceiveRest: false, toArchived: true })) });
    await screen.findByText('CEM-01');
    expect(screen.queryByText(/is archived/)).not.toBeInTheDocument();
  });

  it('another short transfer, opened from this one, starts with nothing of this one', async () => {
    const other = short({ id: 't2', docNo: 'DN-8', lines: [{ ...line, id: L2, shortQty: '2', receivedQty: '8' }] });
    stubApi({ '/auth/refresh': session, '/transfers/t1': get(short()), '/transfers/t2': get(other), [REST]: reply(500, { code: 'INTERNAL' }) });
    const router = createMemoryRouter([{ path: '/transfers/:id', element: <TransferDetail /> }], { initialEntries: ['/transfers/t1'] });
    render(<AuthProvider><RouterProvider router={router} /></AuthProvider>);
    await qty();
    const date = () => screen.getByLabelText(/^Date/) as HTMLInputElement;
    const today = date().value;
    fireEvent.change(date(), { target: { value: '2026-11-20' } });
    await send();
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();

    await act(() => router.navigate('/transfers/t2'));
    expect(await screen.findByText('DN-8')).toBeInTheDocument();
    expect(await qty()).toHaveValue('2');
    expect(date()).toHaveValue(today);
    expect(screen.queryByText('Something went wrong. Please try again.')).not.toBeInTheDocument();
    expect(screen.queryByText(/Part of this transfer has just been received/)).not.toBeInTheDocument();
  });

  it('refuses more than is missing, nothing at all, and a day before the first receipt, without calling the server', async () => {
    const mock = open({ '/transfers/t1': get(short()) });
    fireEvent.change(await qty(), { target: { value: '4.5' } });
    await send();
    expect(await screen.findByText('Enter a quantity, no more than is missing.')).toBeInTheDocument();
    fireEvent.change(await qty(), { target: { value: '0' } });
    await send();
    expect(await screen.findByText('Enter a quantity for at least one item.')).toBeInTheDocument();
    fireEvent.change(await qty(), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Date received'), { target: { value: '2026-11-11' } });
    await send();
    expect(await screen.findByText(/Choose a date that is not before the first receipt/)).toBeInTheDocument();
    expect(callsTo(mock, REST)).toHaveLength(0);
  });

  it('when someone else received part of it meanwhile, says so and reads the transfer again', async () => {
    const mock = open({
      '/transfers/t1': get(short()),
      [REST]: reply(422, { code: 'VALIDATION_FAILED', details: { fields: [{ path: 'lines.0.qty', code: 'custom' }] } }),
    });
    await qty();
    const before = callsTo(mock, '/transfers/t1').length;
    await send();
    expect(await screen.findByText(/Part of this transfer has just been received/)).toBeInTheDocument();
    await waitFor(() => expect(callsTo(mock, '/transfers/t1').length).toBeGreaterThan(before));
  });

  it('a send repeated after a lost answer carries the same id; an edit gives it a new one', async () => {
    const mock = open({ '/transfers/t1': get(short()), [REST]: reply(503, { code: 'INTERNAL' }) });
    const input = await qty();
    await send();
    await waitFor(() => expect(callsTo(mock, REST)).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Receive the rest' })).toBeEnabled());
    await send();
    await waitFor(() => expect(callsTo(mock, REST)).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Receive the rest' })).toBeEnabled());
    fireEvent.change(input, { target: { value: '2' } });
    await send();
    await waitFor(() => expect(callsTo(mock, REST)).toHaveLength(3));
    const ids = callsTo(mock, REST).map((c) => bodyOf(c).clientCommandId);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
    // The edited one says what it thought was missing, so the server refuses it if the first did land.
    expect(bodyOf(callsTo(mock, REST)[2]).lines).toEqual([{ lineId: L1, qty: '2', missingQty: '4' }]);
  });

  it('nothing on the form can be changed while it is sent; when the send fails, it comes back as it was', async () => {
    let answer: (r: ReturnType<typeof reply>) => void = () => undefined;
    const mock = open({ '/transfers/t1': get(short()), [REST]: () => new Promise((resolve) => { answer = resolve; }) });
    fireEvent.change(await qty(), { target: { value: '1' } });
    await send();
    await waitFor(() => expect(callsTo(mock, REST)).toHaveLength(1));
    expect(await qty()).toBeDisabled();
    expect(screen.getByLabelText('Date received')).toBeDisabled();
    // A browser takes the focus off a button that is turned off.
    act(() => (document.activeElement as HTMLElement).blur());

    await act(async () => answer(reply(500, { code: 'INTERNAL' })));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(await qty()).toBeEnabled();
    expect(await qty()).toHaveValue('1');
    expect(screen.getByRole('button', { name: 'Receive the rest' })).toHaveFocus();
  });

  it('Enter goes on to the next quantity and from the last to the button, held down one step only; it never sends', async () => {
    const both = short({ lines: [line, { ...full, receivedQty: '8', shortQty: '2', shortValue: '40.00' }] });
    const mock = open({ '/transfers/t1': get(both), [REST]: reply(500, { code: 'INTERNAL' }) });
    const u = userEvent.setup();
    const [first, second] = await screen.findAllByLabelText(/Quantity arrived now/);
    const button = screen.getByRole('button', { name: 'Receive the rest' });
    for (const box of [first, second]) expect(box).toHaveAttribute('enterkeyhint', 'next');
    await u.clear(first!);
    await u.type(first!, '3{Enter}');
    expect(second).toHaveFocus();
    // What is typed replaces the figure filled in, as after Tab.
    await u.keyboard('1');
    expect(second).toHaveValue('1');
    await u.keyboard('{Enter}');
    expect(button).toHaveFocus();
    expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false);
    await u.type(screen.getByLabelText('Date received'), '{Enter}');
    expect(button).toHaveFocus();
    expect(callsTo(mock, REST)).toHaveLength(0);
    await u.keyboard('{Enter}');
    await waitFor(() => expect(callsTo(mock, REST)).toHaveLength(1));
    expect(bodyOf(callsTo(mock, REST)[0]).lines).toEqual([{ lineId: L1, qty: '3', missingQty: '4' }, { lineId: L2, qty: '1', missingQty: '2' }]);
  });

  it('is not offered when the server says the reader may not, or says nothing (a copy from before)', async () => {
    open({ '/transfers/t1': get(received) });
    expect(await screen.findByText('CEM-01')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Receive the rest' })).not.toBeInTheDocument();
  });

  it('is labelled in Arabic', async () => {
    await setLocale('ar');
    open({ '/transfers/t1': get(short()) });
    expect(await screen.findByRole('button', { name: 'استلام الباقي' })).toBeInTheDocument();
    expect(screen.getByLabelText(/الكمية التي وصلت الآن/)).toHaveValue('4');
  });
});

describe('TransferDetail dates (D-024)', () => {
  pinProcessTimeZone('UTC');
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it("dates dispatch, receipt and cancellation in the company's zone", async () => {
    open({
      '/transfers/t1': get(view({
        status: 'CANCELLED', canReceive: false, canCancel: false,
        occurredAt: LATE, receivedAt: LATE, cancelledAt: LATE, cancelledBy: { id: 'u', name: 'Saif' }, cancelReason: 'Wrong site',
      })),
    });
    await screen.findByText('Wrong site');
    expect(screen.getAllByText(NAIROBI_DAY)).toHaveLength(3);
    expect(screen.queryByText('2026-11-18')).not.toBeInTheDocument();
  });

  it("offers the company's today as the latest receipt day", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(LATE));
    try {
      open({ '/transfers/t1': get(view()) });
      const date = await screen.findByLabelText('Date received');
      expect(date).toHaveValue(NAIROBI_DAY);
      expect(date).toHaveAttribute('max', NAIROBI_DAY);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('TransferDetail unsaved changes (M22 Task 5)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  const back = () => screen.getByRole('link', { name: 'All transfers' });

  it('asks before leaving with unsaved input', async () => {
    const u = userEvent.setup();
    open({ '/transfers/t1': get(view()) }, true);
    fireEvent.change(await screen.findByLabelText(/Received quantity for/), { target: { value: '6' } });
    await u.click(back());
    expect(await screen.findByRole('dialog', { name: 'Leave this page?' })).toBeInTheDocument();
    expect(screen.queryByText('transfers list')).not.toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Leave without saving' }));
    expect(await screen.findByText('transfers list')).toBeInTheDocument();
  });

  // A receipt does not navigate (brief defect: there is no post-save route); it replaces the form with the result.
  it('saves and moves on without asking: after receiving, the back link just goes', async () => {
    const u = userEvent.setup();
    open({ '/transfers/t1': get(view()), '/transfers/t1/receive': reply(201, received) }, true);
    fireEvent.change(await screen.findByLabelText(/Received quantity for/), { target: { value: '6' } });
    await u.click(screen.getByRole('button', { name: 'Confirm receipt' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Confirm receipt' })).not.toBeInTheDocument());
    await u.click(back());
    expect(await screen.findByText('transfers list')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
