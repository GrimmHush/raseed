import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useCompanyCurrency, useCompanyTimeZone } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { STALE_TEXT, staleBody } from '../test/staleText';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { CompanySettings } from './CompanySettings';

const session = reply(200, {
  accessToken: 't',
  user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
});
const company = (over: Record<string, unknown> = {}) => ({
  name: 'Nairobi Contractors Ltd', timezone: 'Africa/Nairobi', currency: 'KES', backdateLimitDays: 7, expiryAlertDays: 30, transferOverdueDays: 7, ...over,
});

/** Shows the zone the session carries, so a test can see it change without a reload. */
function ZoneProbe() {
  return <><p data-testid="zone">{useCompanyTimeZone()}</p><p data-testid="currency">{useCompanyCurrency()}</p></>;
}

function open(handlers: Parameters<typeof stubApi>[0]) {
  const mock = stubApi({ '/auth/refresh': session, ...handlers });
  render(
    <AuthProvider>
      <MemoryRouter><CompanySettings /><ZoneProbe /></MemoryRouter>
    </AuthProvider>,
  );
  return mock;
}
const patches = (mock: ReturnType<typeof stubApi>) => callsTo(mock, '/company').filter(([, init]) => init?.method === 'PATCH');

describe('CompanySettings', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('has one page heading', async () => {
    open({ '/company': reply(200, company()) });
    await screen.findByLabelText('Timezone');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('management saves a timezone and the session takes it at once', async () => {
    const mock = open({
      '/company': (init) => (init.method === 'PATCH' ? reply(200, company({ timezone: 'Asia/Dubai' })) : reply(200, company())),
    });
    const u = userEvent.setup();
    const zone = await screen.findByLabelText('Timezone');
    expect(zone).toHaveValue('Africa/Nairobi');
    await u.selectOptions(zone, 'Asia/Dubai');
    await u.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Settings saved.')).toBeInTheDocument();
    expect(bodyOf(patches(mock)[0])).toMatchObject({ timezone: 'Asia/Dubai', backdateLimitDays: 7, expiryAlertDays: 30, transferOverdueDays: 7 });
    await waitFor(() => expect(screen.getByTestId('zone')).toHaveTextContent('Asia/Dubai'));
  });

  it('management turns automatic item codes on (M37)', async () => {
    const mock = open({ '/company': (init) => reply(200, company({ autoItemCodes: init.method === 'PATCH' })) });
    const u = userEvent.setup();
    const box = await screen.findByLabelText('Automatic item codes');
    expect(box).not.toBeChecked();
    await u.click(box);
    await u.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Settings saved.')).toBeInTheDocument();
    expect(bodyOf(patches(mock)[0]).autoItemCodes).toBe(true);
    expect(box).toBeChecked();
  });

  it('management saves a currency through PATCH /company and the session takes it at once', async () => {
    const mock = open({
      '/company': (init) => (init.method === 'PATCH' ? reply(200, company({ currency: 'EGP' })) : reply(200, company())),
    });
    const u = userEvent.setup();
    const select = await screen.findByLabelText('Currency');
    expect(select).toHaveValue('KES');
    expect(screen.getByTestId('currency')).toHaveTextContent('KES');
    await u.selectOptions(select, 'EGP');
    await u.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Settings saved.')).toBeInTheDocument();
    expect(bodyOf(patches(mock)[0])).toMatchObject({ currency: 'EGP' });
    await waitFor(() => expect(screen.getByTestId('currency')).toHaveTextContent('EGP'));
  });

  it('CURRENCY_LOCKED shows the translated message and goes back to the saved currency', async () => {
    open({
      '/company': (init) => (init.method === 'PATCH' ? reply(409, { code: 'CURRENCY_LOCKED', movements: 3 }) : reply(200, company())),
    });
    const u = userEvent.setup();
    const select = await screen.findByLabelText('Currency');
    await u.selectOptions(select, 'USD');
    await u.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('The currency cannot be changed once the company has movements.')).toBeInTheDocument();
    expect(screen.getByLabelText('Currency')).toHaveValue('KES');
    expect(screen.getByTestId('currency')).toHaveTextContent('KES');
  });

  it('management renames the company', async () => {
    const mock = open({
      '/company': (init) => (init.method === 'PATCH' ? reply(200, company({ name: 'Nairobi Builders' })) : reply(200, company())),
    });
    const u = userEvent.setup();
    const name = await screen.findByLabelText('Company name');
    await u.clear(name);
    await u.click(screen.getByRole('button', { name: 'Save' }));
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(patches(mock)).toHaveLength(0);
    await u.type(name, 'Nairobi Builders');
    await u.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Settings saved.')).toBeInTheDocument();
    expect(bodyOf(patches(mock)[0])).toMatchObject({ name: 'Nairobi Builders' });
  });

  it('a locked currency is shown as locked, not offered', async () => {
    open({ '/company': reply(200, company({ currencyLocked: true })) });
    expect(await screen.findByLabelText('Currency')).toBeDisabled();
  });

  it('a browser that cannot list zones gets a field to type one in', async () => {
    const list = Intl.supportedValuesOf;
    Object.assign(Intl, { supportedValuesOf: undefined });
    try {
      open({ '/company': reply(200, company()) });
      expect(await screen.findByRole('textbox', { name: 'Timezone' })).toHaveValue('Africa/Nairobi');
    } finally {
      Object.assign(Intl, { supportedValuesOf: list });
    }
  });

  it('a saved zone the browser does not list stays chosen', async () => {
    open({ '/company': reply(200, company({ timezone: 'Etc/Old_Zone' })) });
    expect(await screen.findByLabelText('Timezone')).toHaveValue('Etc/Old_Zone');
  });

  it('shows the server refusal against the timezone field', async () => {
    // A zone this runtime accepts but the server refuses: the server's answer is the one shown.
    open({
      '/company': (init) => (init.method === 'PATCH' ? reply(422, { code: 'INVALID_TIMEZONE' }) : reply(200, company())),
    });
    const u = userEvent.setup();
    const zone = await screen.findByLabelText('Timezone');
    await u.selectOptions(zone, 'Asia/Dubai');
    await u.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('This timezone isn\'t known. Write it like Africa/Nairobi.')).toBeInTheDocument();
    expect(screen.getByTestId('zone')).toHaveTextContent('Africa/Nairobi');
  });

  it('refuses an out-of-range day count without calling the server', async () => {
    const mock = open({ '/company': reply(200, company()) });
    const u = userEvent.setup();
    const alert = await screen.findByLabelText('Expiry alert (days before)');
    await u.clear(alert);
    await u.type(alert, '0');
    await u.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter 1 or more.')).toBeInTheDocument();
    expect(patches(mock)).toHaveLength(0);
  });
});

describe('CompanySettings hidden issue fields', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('shows the five checkboxes as the company has them and saves the ticked set', async () => {
    const mock = open({
      '/company': (init) => (init.method === 'PATCH'
        ? reply(200, company({ hiddenIssueFields: ['apartment', 'supervisor'] }))
        : reply(200, company({ hiddenIssueFields: ['apartment'] }))),
    });
    const u = userEvent.setup();
    const group = await screen.findByRole('group', { name: 'Hidden issue fields' });
    const boxes = within(group).getAllByRole('checkbox');
    expect(boxes.map((box) => (box as HTMLInputElement).checked)).toEqual([false, false, true, false, false]);
    await u.click(within(group).getByLabelText('Supervisor'));
    await u.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Settings saved.')).toBeInTheDocument();
    expect(bodyOf(patches(mock)[0]).hiddenIssueFields).toEqual(['apartment', 'supervisor']);
  });
});

describe('CompanySettings stale saves (O8, D-128)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it.each(['en', 'ar'] as const)('on STALE_WRITE offers reload (%s)', async (locale) => {
    await setLocale(locale);
    const text = STALE_TEXT[locale];
    let reads = 0;
    const mock = open({
      '/company': (init) => {
        if (init.method === 'PATCH') return reply(409, staleBody(company({ timezone: 'Asia/Dubai', version: 4 })));
        reads += 1;
        return reply(200, reads === 1 ? company({ version: 3 }) : company({ timezone: 'Asia/Dubai', version: 4 }));
      },
    });
    const u = userEvent.setup();
    const zone = await screen.findByRole('combobox', { name: /Timezone|المنطقة الزمنية/ });
    await u.selectOptions(zone, 'Asia/Riyadh');
    await u.click(screen.getByRole('button', { name: text.save }));

    // The save carried the version the form was loaded at, and the refusal says so with a Reload.
    expect(await screen.findByText(text.message)).toBeInTheDocument();
    expect(bodyOf(patches(mock)[0])).toMatchObject({ timezone: 'Asia/Riyadh', version: 3 });
    expect(screen.getByTestId('zone')).toHaveTextContent('Africa/Nairobi');

    await u.click(screen.getByRole('button', { name: text.reload }));
    // Reload shows what is saved now and the message goes; the next save sends the new version.
    await waitFor(() => expect(screen.getByRole('combobox', { name: /Timezone|المنطقة الزمنية/ })).toHaveValue('Asia/Dubai'));
    expect(screen.queryByText(text.message)).not.toBeInTheDocument();
    expect(reads).toBe(2);
    await u.click(screen.getByRole('button', { name: text.save }));
    await waitFor(() => expect(patches(mock)).toHaveLength(2));
    expect(bodyOf(patches(mock)[1])).toMatchObject({ timezone: 'Asia/Dubai', version: 4 });
  });
});
