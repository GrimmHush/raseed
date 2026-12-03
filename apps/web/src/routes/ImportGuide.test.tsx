import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IMPORT_TEMPLATES, ImportKind } from '@raseed/shared';
import { AppRoutes } from '../App';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { callsTo, reply, stubApi } from '../test/stubApi';

const sessionAs = (role: string, locale: 'en' | 'ar' = 'en') =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale, homeProjectId: null },
    company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: locale, timezone: 'Africa/Nairobi' },
  });

function open(role = 'STORES_MANAGER', locale: 'en' | 'ar' = 'en') {
  const mock = stubApi({ '/auth/refresh': sessionAs(role, locale) });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/imports/guide']}><AppRoutes /></MemoryRouter>
    </AuthProvider>,
  );
  return mock;
}

describe('ImportGuide', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('renders six steps, each with its screenshot from the English folder', async () => {
    open();
    expect(await screen.findByRole('heading', { name: 'How to import your data', level: 1 })).toBeInTheDocument();
    // The steps are the list's own items; step 3's rules are a nested list.
    const steps = [...screen.getByRole('list', { name: 'Steps' }).children] as HTMLElement[];
    expect(steps).toHaveLength(6);
    steps.forEach((step, i) => {
      expect(within(step).getByRole('heading', { level: 2 })).toBeInTheDocument();
      expect(within(step).getByRole('img')).toHaveAttribute('src', `/guide/en/step-${i + 1}.png`);
    });
    expect(within(steps[0]!).getByRole('heading', { level: 2 })).toHaveTextContent('Choose what to import');
    expect(within(steps[5]!).getByRole('heading', { level: 2 })).toHaveTextContent('Confirm');
  });

  it('lists every ITEMS column label from the template, with the required ones marked', async () => {
    open();
    const items = await screen.findByRole('table', { name: 'Items' });
    const rows = within(items).getAllByRole('row').slice(1);
    const columns = IMPORT_TEMPLATES[ImportKind.ITEMS].columns;
    expect(rows.map((r) => within(r).getAllByRole('cell')[0]!.querySelector('[data-label]')!.textContent)).toEqual(columns.map((c) => c.labelEn));
    rows.forEach((row, i) => {
      const cells = within(row).getAllByRole('cell');
      expect(cells[1]).toHaveTextContent(columns[i]!.required ? 'Required' : 'Optional');
      expect(cells[2]).toHaveTextContent(columns[i]!.helpEn);
    });
    // One reference table per template.
    for (const name of ['Items', 'Opening balances', 'Historical movements', 'Assets', 'Plan lines']) {
      expect(screen.getByRole('table', { name })).toBeInTheDocument();
    }
  });

  it('states the import order and that imported rows sit at the start of their day', async () => {
    open();
    const order = await screen.findByRole('region', { name: 'Import order' });
    expect(within(order).getAllByRole('listitem').map((li) => li.textContent)).toEqual(
      ['Items', 'Opening balances', 'Historical movements', 'Assets', 'Plan lines'],
    );
    expect(order).toHaveTextContent('start of their day');
  });

  it('renders in Arabic, rtl, with the Arabic labels and the Arabic screenshots', async () => {
    await setLocale('ar');
    open('STORES_MANAGER', 'ar');
    expect(await screen.findByRole('heading', { name: 'طريقة استيراد بياناتك', level: 1 })).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    const steps = [...screen.getByRole('list', { name: 'الخطوات' }).children] as HTMLElement[];
    expect(steps.map((s) => within(s).getByRole('img').getAttribute('src'))).toEqual(
      [1, 2, 3, 4, 5, 6].map((n) => `/guide/ar/step-${n}.png`),
    );
    const items = screen.getByRole('table', { name: 'الأصناف' });
    const labels = within(items).getAllByRole('row').slice(1).map((r) => r.querySelector('[data-label]')!.textContent);
    expect(labels).toEqual(IMPORT_TEMPLATES[ImportKind.ITEMS].columns.map((c) => c.labelAr));
    expect(within(items).getAllByText('مطلوب').length).toBe(IMPORT_TEMPLATES[ImportKind.ITEMS].columns.filter((c) => c.required).length);
  });

  it('links the stores manager to the import centre, and makes no import API call', async () => {
    const mock = open();
    expect(await screen.findByRole('link', { name: 'Open the import centre' })).toHaveAttribute('href', '/imports');
    expect(callsTo(mock, '/imports')).toHaveLength(0);
  });

  it('opens for MANAGEMENT without a link to the import centre, which is not theirs', async () => {
    const mock = open('MANAGEMENT');
    expect(await screen.findByRole('heading', { name: 'How to import your data', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open the import centre' })).not.toBeInTheDocument();
    expect(mock.mock.calls.map((c) => String(c[0])).filter((u) => u.includes('/imports'))).toEqual([]);
  });

  it.each(['STOREKEEPER', 'ACCOUNTANT'])('sends %s from the guide to the dashboard', async (role) => {
    open(role);
    expect(await screen.findByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'How to import your data', level: 1 })).not.toBeInTheDocument();
  });
});
