import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { COMPANY_ZONE, LATE, NAIROBI_DAY, pinProcessTimeZone } from '../test/timeZone';
import { ReturnSourcePicker } from './ReturnSourcePicker';
import { qu } from '../test/qtyUnit';

const P1 = '11111111-1111-4111-8111-111111111111';
const I1 = '33333333-3333-4333-8333-333333333333';
const PATH = `/movements/returnable-issues?projectId=${P1}&itemId=${I1}`;
const issue = { id: 'i1', occurredAt: '2026-11-05T09:00:00.000Z', qty: '10', returnedQty: '2.5', returnableQty: '7.5', block: 'A', element: 'Slab' };

function show(handlers: Parameters<typeof stubApi>[0], value = '', onChange = vi.fn()) {
  const mock = stubApi({
    '/auth/refresh': reply(200, {
      accessToken: 't',
      user: { id: 'u', name: 'Saif', role: 'STOREKEEPER', locale: 'en', homeProjectId: P1 },
      company: { id: 'c', name: 'Co', defaultLocale: 'en', timezone: COMPANY_ZONE },
    }),
    ...handlers,
  });
  render(<AuthProvider><ReturnSourcePicker projectId={P1} itemId={I1} unit="bag" value={value} onChange={onChange} /></AuthProvider>);
  return { mock, onChange };
}

describe('ReturnSourcePicker', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('lists the returnable issues after "Not from a specific issue", and reports the chosen one', async () => {
    const { mock, onChange } = show({ [PATH]: reply(200, [issue]) });
    const select = await screen.findByLabelText('Returning from');
    await waitFor(() => expect(Array.from(select.querySelectorAll('option')).map((o) => o.textContent)).toHaveLength(2));
    expect(select.querySelectorAll('option')[0]).toHaveTextContent('Not from a specific issue');
    await userEvent.setup().selectOptions(select, 'i1');
    expect(onChange).toHaveBeenCalledWith('i1', expect.objectContaining({ returnableQty: '7.5' }));
    expect(callsTo(mock, PATH)).toHaveLength(1);
  });

  it('shows the returnable quantity of the chosen issue', async () => {
    show({ [PATH]: reply(200, [issue]) }, 'i1');
    expect(await screen.findByText((_c, el) => el?.tagName === 'P' && el.textContent === `Returnable from this issue: ${qu('7.5', 'bag')}`)).toBeInTheDocument();
  });

  it('still offers "Not from a specific issue" when the list cannot be loaded, and says so', async () => {
    show({ [PATH]: reply(500, { code: 'INTERNAL' }) });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Not from a specific issue' })).toBeInTheDocument();
  });
});

describe('ReturnSourcePicker dates (D-024)', () => {
  pinProcessTimeZone('UTC');
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("dates each issue in the company's zone, not by slicing the instant", async () => {
    show({ [PATH]: reply(200, [{ ...issue, occurredAt: LATE }]) });
    const select = await screen.findByLabelText('Returning from');
    await waitFor(() => expect(select.querySelectorAll('option')).toHaveLength(2));
    expect(select.querySelectorAll('option')[1]!.textContent).toMatch(new RegExp(`^${NAIROBI_DAY} · `));
  });
});
