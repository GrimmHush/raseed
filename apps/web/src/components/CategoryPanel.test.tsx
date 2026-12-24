import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../i18n';
import { AuthProvider } from '../auth/AuthProvider';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { CategoryPanel } from './CategoryPanel';

const cat = (id: string, nameEn: string | null, nameAr: string | null) => ({
  id, nameEn, nameAr, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
});

const CEMENT = cat('c1', 'Cement', 'الأسمنت');
const REBAR = cat('c2', 'Rebar', null);
const SAND = cat('c3', null, 'الرمل');

const sessionAs = (role: string) =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: null },
    company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en' },
  });

function open(role: string, handlers: Parameters<typeof stubApi>[0] = {}) {
  const mock = stubApi({ '/auth/refresh': sessionAs(role), '/catalog/categories': reply(200, [CEMENT, REBAR, SAND]), ...handlers });
  render(<AuthProvider><CategoryPanel /></AuthProvider>);
  return mock;
}

const posts = (mock: ReturnType<typeof stubApi>) =>
  callsTo(mock, '/catalog/categories').filter(([, init]) => init?.method === 'POST');

const NAMES_MESSAGE = 'A category needs a name in English or Arabic. Keep at least one.';

describe('CategoryPanel', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('lists categories by name, falling back to the other language when one is missing', async () => {
    open('STORES_MANAGER');
    const list = await screen.findByRole('list', { name: 'Categories' });
    expect(within(list).getByText('Cement')).toBeInTheDocument();
    expect(within(list).getByText('Rebar')).toBeInTheDocument();
    expect(within(list).getByText('الرمل')).toBeInTheDocument();
  });

  it('says so when there are no categories yet', async () => {
    open('STORES_MANAGER', { '/catalog/categories': reply(200, []) });
    expect(await screen.findByText('No categories yet. Add one before adding items.')).toBeInTheDocument();
  });

  it('adds a category with one name, then shows it in the list', async () => {
    let created = false;
    const mock = open('STORES_MANAGER', {
      '/catalog/categories': (init) => {
        if (init.method === 'POST') { created = true; return reply(201, cat('c9', 'Paint', null)); }
        return reply(200, created ? [CEMENT, cat('c9', 'Paint', null)] : [CEMENT]);
      },
    });
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Name (English)'), 'Paint');
    await u.click(screen.getByRole('button', { name: 'Add category' }));
    expect(await screen.findByText('Paint', { selector: 'bdi' })).toBeInTheDocument();
    expect(bodyOf(posts(mock)[0])).toEqual({ nameEn: 'Paint' });
    // The form is ready for the next one.
    expect(screen.getByLabelText('Name (English)')).toHaveValue('');
  });

  it('requires at least one of the two names before submitting', async () => {
    const mock = open('STORES_MANAGER', { '/catalog/categories': (init) => (init.method === 'POST' ? reply(201, cat('c9', null, 'دهان')) : reply(200, [])) });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Add category' }));
    expect(await screen.findByText(NAMES_MESSAGE)).toBeInTheDocument();
    expect(posts(mock)).toHaveLength(0);
    for (const name of ['Name (English)', 'Name (Arabic)']) {
      expect(screen.getByLabelText(name)).toBeInvalid();
      expect(screen.getByLabelText(name)).toHaveAccessibleDescription(new RegExp(NAMES_MESSAGE));
    }

    // Control: an Arabic-only category is valid (the same rule as items).
    await u.type(screen.getByLabelText('Name (Arabic)'), 'دهان');
    await u.click(screen.getByRole('button', { name: 'Add category' }));
    await vi.waitFor(() => expect(posts(mock)).toHaveLength(1));
    expect(bodyOf(posts(mock)[0])).toEqual({ nameAr: 'دهان' });
  });

  it('shows CATEGORY_NAME_TAKEN and keeps what was typed', async () => {
    open('STORES_MANAGER', {
      '/catalog/categories': (init) => (init.method === 'POST' ? reply(409, { code: 'CATEGORY_NAME_TAKEN' }) : reply(200, [CEMENT])),
    });
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Name (English)'), 'Cement');
    await u.click(screen.getByRole('button', { name: 'Add category' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Another category already has this name. Choose a different one.');
    expect(screen.getByLabelText('Name (English)')).toHaveValue('Cement');
  });

  it('shows the names message for a 422 that names the pair', async () => {
    open('STORES_MANAGER', {
      '/catalog/categories': (init) =>
        init.method === 'POST'
          ? reply(422, { code: 'VALIDATION_FAILED', details: { fields: [{ path: 'nameEn', code: 'custom' }] } })
          : reply(200, []),
    });
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Name (Arabic)'), 'x');
    await u.click(screen.getByRole('button', { name: 'Add category' }));
    expect(await screen.findByText(NAMES_MESSAGE)).toBeInTheDocument();
  });

  it('falls back to a form-level message for a 422 that names no field', async () => {
    open('STORES_MANAGER', {
      '/catalog/categories': (init) => (init.method === 'POST' ? reply(422, { code: 'VALIDATION_FAILED' }) : reply(200, [])),
    });
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Name (English)'), 'x');
    await u.click(screen.getByRole('button', { name: 'Add category' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Some details need another look. Check the fields and try again.');
  });

  it.each(['STOREKEEPER', 'ACCOUNTANT', 'MANAGEMENT'])('lets %s read the categories but offers no way to add one', async (role) => {
    open(role);
    expect(await screen.findByText('Cement')).toBeInTheDocument();
    expect(screen.queryByLabelText('Name (English)')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add category' })).not.toBeInTheDocument();
  });

  it('offers a STORES_MANAGER the add form (the control for the test above)', async () => {
    open('STORES_MANAGER');
    expect(await screen.findByRole('button', { name: 'Add category' })).toBeEnabled();
  });
});
