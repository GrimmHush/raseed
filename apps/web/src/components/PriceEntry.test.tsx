import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CardRow } from '../api/queries';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { PriceEntry } from './PriceEntry';

const P1 = '11111111-1111-4111-8111-111111111111';
const M1 = '44444444-4444-4444-8444-444444444444';
const PRICE = `/movements/${M1}/price`;
const SAVED = 'Price saved. The movements from it onward have been revalued.';

const session = reply(200, {
  accessToken: 't',
  user: { id: 'u', name: 'Saif', role: 'ACCOUNTANT', locale: 'en', homeProjectId: P1 },
  company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en' },
});

const pending: CardRow = {
  id: M1,
  type: 'RECEIPT',
  direction: 'IN',
  projectId: P1,
  qty: '100',
  unitPrice: null,
  unitCost: '0',
  totalValue: '0',
  pricePending: true,
  occurredAt: '2026-11-03T12:00:00.000Z',
  voided: false,
  inBalance: true,
  negative: false,
  runningBalance: { qty: '100', avgCost: '0', value: '0' },
  actions: { void: false, correct: false, requestEdit: false },
  voidReason: null,
  reason: null,
  returnReason: null,
  returnNote: null,
  transferId: null,
  docNo: null,
  supplier: null,
  expiryDate: null,
  block: null,
  floor: null,
  apartment: null,
  element: null,
  supervisor: null,
  customFields: null, changeRequested: false,
};

/** The movement the PATCH echoes back. Deliberately misleading: nothing here may reach the screen. */
const echoed = reply(200, { id: M1, type: 'RECEIPT', projectId: P1, itemId: 'i', qty: '999', pricePending: false });

function open(handlers: Parameters<typeof stubApi>[0] = {}) {
  const settled = vi.fn();
  const cancelled = vi.fn();
  const mock = stubApi({ '/auth/refresh': session, [PRICE]: echoed, ...handlers });
  render(
    <AuthProvider>
      <PriceEntry row={pending} onSettled={settled} onCancel={cancelled} />
    </AuthProvider>,
  );
  return { mock, settled, cancelled };
}

const type = async (text: string) => {
  const user = userEvent.setup();
  await user.clear(screen.getByLabelText('Unit price (KES)'));
  await user.type(screen.getByLabelText('Unit price (KES)'), text);
  await user.click(screen.getByRole('button', { name: 'Save price' }));
};

describe('PriceEntry', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('patches the receipt price route and reports the save, never the echoed movement', async () => {
    const { mock, settled } = open();
    await type('810.5');
    const calls = callsTo(mock, PRICE);
    expect(calls).toHaveLength(1);
    expect((calls[0]![1] as RequestInit).method).toBe('PATCH');
    expect(bodyOf(calls[0])).toEqual({ unitPrice: '810.5' });
    expect(settled).toHaveBeenCalledWith(SAVED);
  });

  it('keeps all four decimal places the price column holds', async () => {
    const { mock } = open();
    await type('10.2525');
    expect(bodyOf(callsTo(mock, PRICE)[0])).toEqual({ unitPrice: '10.2525' });
  });

  /** Section 12 is about what is displayed; refusing what an Arabic keyboard types would leave the accountant unable to work. */
  it('normalises Arabic-Indic digits and the Arabic decimal separator, as the entry screen does', async () => {
    const { mock, settled } = open();
    await type('٨١٠٫٥');
    // What the field shows is already Western, which is the half of this section 12 requires.
    expect(screen.getByLabelText('Unit price (KES)')).toHaveValue('810.5');
    expect(bodyOf(callsTo(mock, PRICE)[0])).toEqual({ unitPrice: '810.5' });
    expect(settled).toHaveBeenCalledWith(SAVED);
  });

  describe('what the shared schema refuses', () => {
    // setReceiptPriceSchema is the single source of these rules; the component states none of them.
    it.each([
      ['a fifth decimal place', '1.00001'],
      ['a non-number', 'abc'],
      ['a negative price', '-5'],
    ])('refuses %s against the field and sends nothing', async (_name, value) => {
      const { mock, settled } = open();
      await type(value);
      expect(screen.getByText('Enter a valid price.')).toBeInTheDocument();
      expect(callsTo(mock, PRICE)).toHaveLength(0);
      expect(settled).not.toHaveBeenCalled();
    });

    it('refuses an empty price, which is not the same as leaving a receipt pending', async () => {
      const { mock, settled } = open();
      await userEvent.setup().click(screen.getByRole('button', { name: 'Save price' }));
      expect(screen.getByText('Enter a valid price.')).toBeInTheDocument();
      expect(callsTo(mock, PRICE)).toHaveLength(0);
      expect(settled).not.toHaveBeenCalled();
    });

    it('accepts zero, which is a real free delivery', async () => {
      const { mock } = open();
      await type('0');
      expect(bodyOf(callsTo(mock, PRICE)[0])).toEqual({ unitPrice: '0' });
    });
  });

  /** An ordinary race between two managers working the same alert, not an error state. */
  it('settles a PRICE_NOT_PENDING race upward with its reason, so the caller re-reads the card', async () => {
    const { settled } = open({ [PRICE]: reply(409, { code: 'PRICE_NOT_PENDING' }) });
    await type('800');
    expect(settled).toHaveBeenCalledWith('This receipt already has its price. Reload the page to see it.');
  });

  it('shows a PRICE_NOT_ALLOWED refusal in the form and settles nothing', async () => {
    const { settled } = open({ [PRICE]: reply(403, { code: 'PRICE_NOT_ALLOWED' }) });
    await type('800');
    expect(await screen.findByRole('alert')).toHaveTextContent('You can\'t enter prices on this project. Ask your stores manager.');
    expect(settled).not.toHaveBeenCalled();
    // The form is still there with the typed price, so the refusal does not cost the user their work.
    expect(screen.getByLabelText('Unit price (KES)')).toHaveValue('800');
  });

  it('puts a server 422 on the price field', async () => {
    const { settled } = open({
      [PRICE]: reply(422, { code: 'VALIDATION_FAILED', details: { fields: [{ path: 'unitPrice', code: 'custom' }] } }),
    });
    await type('800');
    expect(await screen.findByText('Enter a valid price.')).toBeInTheDocument();
    expect(settled).not.toHaveBeenCalled();
  });

  it('falls back to a form message for a failure that names no field', async () => {
    const { settled } = open({ [PRICE]: reply(500, { code: 'INTERNAL' }) });
    await type('800');
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Please try again.');
    expect(settled).not.toHaveBeenCalled();
  });

  it('cancels without sending anything', async () => {
    const { mock, cancelled } = open();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Cancel' }));
    expect(cancelled).toHaveBeenCalled();
    expect(callsTo(mock, PRICE)).toHaveLength(0);
  });

  it('takes a decimal keypad on a phone (section 8.4), and takes focus when it opens', async () => {
    open();
    const input = await screen.findByLabelText('Unit price (KES)');
    expect(input).toHaveAttribute('inputmode', 'decimal');
    expect(input).toHaveFocus();
  });
});
