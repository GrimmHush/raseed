import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { keyFor } from './CustomFieldsSettings';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';

const sessionAs = (role: string) =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: null },
    company: { id: 'c', name: 'Co', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
  });

const gate = {
  id: 'f1', entity: 'MOVEMENT', key: 'gate', labelEn: 'Gate', labelAr: null, type: 'SELECT', required: false,
  options: ['North', 'South'], active: true, sortOrder: 0,
};
const retired = { ...gate, id: 'f2', key: 'retired', labelEn: 'Retired', type: 'TEXT', options: [], active: false };

function open(role: string, handlers: Parameters<typeof stubApi>[0] = {}) {
  const mock = stubApi({
    '/auth/refresh': sessionAs(role),
    '/custom-fields?entity=ITEM': reply(200, []),
    '/custom-fields?entity=MOVEMENT': reply(200, [gate, retired]),
    ...handlers,
  });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/settings/custom-fields']}><AppRoutes /></MemoryRouter>
    </AuthProvider>,
  );
  return mock;
}

describe('CustomFieldsSettings', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('has one page heading', async () => {
    open('MANAGEMENT');
    await screen.findByRole('list', { name: 'Movement fields (receipts and issues)' });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('lists active and inactive definitions per entity', async () => {
    open('MANAGEMENT');
    const list = await screen.findByRole('list', { name: 'Movement fields (receipts and issues)' });
    expect(within(list).getByText('Gate')).toBeInTheDocument();
    expect(within(list).getByText('Retired')).toBeInTheDocument();
    expect(within(list).getByText('Inactive')).toBeInTheDocument();
  });

  it('is not reachable by a stores manager: no create button, no definitions read', async () => {
    const mock = open('STORES_MANAGER', { '/': reply(200, {}) });
    // Sent to the dashboard (a lazy chunk since M12): wait for it before asserting what is absent.
    expect(await screen.findByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add field/ })).not.toBeInTheDocument();
    expect(callsTo(mock, '/custom-fields?entity=ITEM')).toHaveLength(0);
  });

  it('posts the form body for a new choice field and reloads', async () => {
    const mock = open('MANAGEMENT', {
      '/custom-fields': (init) => reply(init.method === 'POST' ? 201 : 200, { ...gate, id: 'f9' }),
    });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Add field to Item fields' }));
    const dialog = await screen.findByRole('dialog');
    await u.type(within(dialog).getByLabelText('Label (English)'), 'Colour');
    await u.selectOptions(within(dialog).getByLabelText('Type'), 'SELECT');
    await u.type(within(dialog).getByLabelText('Options'), 'Red{Enter}Blue');
    await u.click(within(dialog).getByLabelText('Required'));
    await u.click(within(dialog).getByRole('button', { name: 'Save field' }));
    await waitFor(() => expect(callsTo(mock, '/custom-fields').filter(([, init]) => init?.method === 'POST')).toHaveLength(1));
    const post = callsTo(mock, '/custom-fields').find(([, init]) => init?.method === 'POST');
    expect(bodyOf(post)).toEqual({ entity: 'ITEM', key: 'colour', labelEn: 'Colour', type: 'SELECT', required: true, options: ['Red', 'Blue'] });
  });

  it.each([
    ['Delivery Note No.', [], 'delivery_note_no'],
    ['Gate', ['gate'], 'gate_2'],
    ['Gate', ['gate', 'gate_2'], 'gate_3'],
    ['2nd gate', [], 'nd_gate'],
    ['', [], 'field'],
    ['بوابة', ['field'], 'field_2'],
    ['x'.repeat(80), [], 'x'.repeat(30)],
  ])('makes the key from the label %s with %j taken (D-222)', (label, taken, key) => {
    expect(keyFor(label, taken)).toBe(key);
  });

  it('links the options error to the options field', async () => {
    const mock = open('MANAGEMENT', {});
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Add field to Item fields' }));
    const dialog = await screen.findByRole('dialog');
    await u.type(within(dialog).getByLabelText('Label (English)'), 'Colour');
    await u.selectOptions(within(dialog).getByLabelText('Type'), 'SELECT');
    await u.click(within(dialog).getByRole('button', { name: 'Save field' }));
    const options = within(dialog).getByLabelText('Options');
    await waitFor(() => expect(options).toHaveAttribute('aria-invalid', 'true'));
    expect(options).toHaveAccessibleDescription(/Enter at least one option; options must be different\./);
    expect(callsTo(mock, '/custom-fields').filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  });

  it('says so when the server refuses the field', async () => {
    open('MANAGEMENT', {
      '/custom-fields': () => reply(409, { code: 'CUSTOM_FIELD_KEY_TAKEN' }),
    });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Add field to Item fields' }));
    const dialog = await screen.findByRole('dialog');
    await u.type(within(dialog).getByLabelText('Label (English)'), 'Gate');
    await u.click(within(dialog).getByRole('button', { name: 'Save field' }));
    expect(await within(dialog).findByText('Another custom field already uses this key. Choose a different one.')).toBeInTheDocument();
  });

  it('edits a definition with a patch that cannot touch key or type, and can switch it off', async () => {
    const mock = open('MANAGEMENT', {
      '/custom-fields/f1': () => reply(200, gate),
    });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Edit Gate' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Type')).toBeDisabled();
    await u.click(within(dialog).getByLabelText('Active'));
    await u.click(within(dialog).getByRole('button', { name: 'Save field' }));
    await waitFor(() => expect(callsTo(mock, '/custom-fields/f1')).toHaveLength(1));
    expect(bodyOf(callsTo(mock, '/custom-fields/f1')[0])).toEqual({
      labelEn: 'Gate', labelAr: '', required: false, active: false, options: ['North', 'South'], sortOrder: 0,
    });
  });
});
