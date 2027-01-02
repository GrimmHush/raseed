import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, RouterProvider, Routes, createMemoryRouter, useNavigate } from 'react-router-dom';
import { createItemSchema } from '@raseed/shared';
import { initI18n, setLocale } from '../i18n';
import { AuthProvider } from '../auth/AuthProvider';
import { STALE_TEXT, staleBody } from '../test/staleText';
import { bodyOf, callsTo, callsToPath, reply, stubApi } from '../test/stubApi';
import { ItemForm } from './ItemForm';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const CAT = '33333333-3333-4333-8333-333333333333';
const CATEGORIES = reply(200, [{ id: CAT, nameEn: 'Cement and binders', nameAr: 'الأسمنت' }]);

const item = (over: Record<string, unknown> = {}) => ({
  id: 'i1', code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', categoryId: CAT, unit: 'bag', minQty: null,
  tracksExpiry: false, dimensions: null, pcsPerBox: null, m2PerBox: null, imageUrl: null, notes: null,
  customFields: null, active: true, hasMovements: false, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', ...over,
});

const sessionFor = (role: string) => reply(200, {
  accessToken: 't',
  user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en' },
});
const session = sessionFor('STORES_MANAGER');

const NAME_422 = reply(422, { code: 'VALIDATION_FAILED', details: { fields: [{ path: 'nameEn', code: 'custom' }] } });
const NAMES_MESSAGE_AR = 'يحتاج الصنف إلى اسم بالإنجليزية أو بالعربية. أبقِ أحدهما على الأقل.';
const NAMES_MESSAGE = 'An item needs a name in English or Arabic. Keep at least one.';

/** Moves between routes without unmounting the ItemForm, as a history jump does. */
function Jump({ to, label }: { to: string; label: string }) {
  const navigate = useNavigate();
  return <button type="button" onClick={() => void navigate(to)}>{label}</button>;
}

function open(path: string, handlers: Parameters<typeof stubApi>[0], as = session) {
  const mock = stubApi({ '/auth/refresh': as, '/catalog/categories': CATEGORIES, ...handlers });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/items/new" element={<ItemForm />} />
          <Route path="/items/:id/edit" element={<ItemForm />} />
          <Route path="/items" element={<p>Items list</p>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
  return mock;
}

/** Opens the edit screen for an item and waits until its form is on screen. */
async function openEdit(over: Record<string, unknown>, handlers: Parameters<typeof stubApi>[0] = {}, as = session) {
  const mock = open('/items/i1/edit', { '/catalog/items/i1': reply(200, item(over)), '/items/i1/project-settings': reply(200, []), ...handlers }, as);
  await screen.findByLabelText('Item code');
  return mock;
}

const patches = (mock: ReturnType<typeof stubApi>) => callsTo(mock, '/catalog/items/i1').filter(([, init]) => init?.method === 'PATCH');

describe('ItemForm', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('has one page heading', async () => {
    open('/items/new', {});
    await screen.findByLabelText('Item code');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  describe('creating', () => {
    async function fillRequired(u: ReturnType<typeof userEvent.setup>, code = 'cem-01') {
      await u.type(await screen.findByLabelText('Item code'), code);
      await u.type(screen.getByLabelText('Unit'), 'bag');
      await u.selectOptions(await screen.findByLabelText('Category'), CAT);
    }

    it('requires at least one of the two names before submitting', async () => {
      const mock = open('/items/new', { '/catalog/items': reply(201, item()) });
      const u = userEvent.setup();
      await fillRequired(u);
      await u.click(screen.getByRole('button', { name: 'Save' }));
      // Under the names and again in the error summary.
      expect(await screen.findAllByText(NAMES_MESSAGE)).toHaveLength(2);
      expect(callsTo(mock, '/catalog/items')).toHaveLength(0);

      // Control: with one name the same form goes through, so the refusal was the missing name.
      await u.type(screen.getByLabelText('Name (Arabic)'), 'أسمنت');
      await u.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Items list')).toBeInTheDocument();
      expect(callsTo(mock, '/catalog/items')).toHaveLength(1);
    });

    it('leaves the typed code alone; the shared schema does the uppercasing the API sees', async () => {
      const mock = open('/items/new', { '/catalog/items': reply(201, item()) });
      const u = userEvent.setup();
      await fillRequired(u, 'cem-01');
      await u.type(screen.getByLabelText('Name (English)'), 'Cement');
      expect(screen.getByLabelText('Item code')).toHaveValue('cem-01');
      await u.click(screen.getByRole('button', { name: 'Save' }));
      await screen.findByText('Items list');
      expect(bodyOf(callsTo(mock, '/catalog/items')[0])).toMatchObject({ code: 'CEM-01', nameEn: 'Cement', unit: 'bag', categoryId: CAT });
    });

    it.each([
      ['Arabic-Indic', '٢٥٫٥', '25.5'],
      ['Eastern Arabic-Indic', '۱۰۰', '100'],
    ])('accepts %s digits in the minimum quantity and sends them as Western digits', async (_range, typed, western) => {
      const mock = open('/items/new', { '/catalog/items': reply(201, item()) });
      const u = userEvent.setup();
      await fillRequired(u, 'cem-01');
      await u.type(screen.getByLabelText('Name (English)'), 'Cement');
      fireEvent.change(screen.getByLabelText('Minimum quantity'), { target: { value: typed } });
      // The field shows what will be sent.
      expect(screen.getByLabelText('Minimum quantity')).toHaveValue(western);
      await u.click(screen.getByRole('button', { name: 'Save' }));
      await screen.findByText('Items list');
      expect(bodyOf(callsTo(mock, '/catalog/items')[0])).toMatchObject({ minQty: western });
    });

    it('shows ITEM_CODE_TAKEN against the code field', async () => {
      open('/items/new', { '/catalog/items': reply(409, { code: 'ITEM_CODE_TAKEN' }) });
      const u = userEvent.setup();
      await fillRequired(u);
      await u.type(screen.getByLabelText('Name (English)'), 'Cement');
      await u.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(screen.getByLabelText('Item code')).toHaveAccessibleDescription(/Another item already uses this code\. Choose a different one\./));
      // The user stays on the form with what they typed.
      expect(screen.getByLabelText('Name (English)')).toHaveValue('Cement');
      expect(screen.queryByText('Items list')).not.toBeInTheDocument();
    });
  });

  describe('automatic codes and the same-name warning (M37)', () => {
    const TILES = '44444444-4444-4444-8444-444444444444';
    const TWO = reply(200, [{ id: CAT, nameEn: 'Cement', nameAr: null }, { id: TILES, nameEn: 'Tiles', nameAr: null }]);
    const suggested = (code: string) => reply(200, { code });
    const AUTO = { '/company': reply(200, { autoItemCodes: true }), '/catalog/categories': TWO };
    const NO_TWIN = reply(200, { items: [] });
    const TWIN = reply(200, { items: [{ id: 'i9', code: 'CEM-09', nameEn: 'Cement', nameAr: null, unit: 'bag', tracksExpiry: false, active: true }] });
    const WARNING = 'This name is already in your items';

    it('fills the code from the category and follows a change of category, until the code is typed', async () => {
      open('/items/new', {
        ...AUTO,
        [`/catalog/items/code-suggestion?categoryId=${CAT}`]: suggested('CEM-004'),
        [`/catalog/items/code-suggestion?categoryId=${TILES}`]: suggested('TIL-001'),
      });
      const u = userEvent.setup();
      const code = await screen.findByLabelText('Item code');
      expect(code).toHaveAccessibleDescription('Filled in when you choose a category. You can change it.');
      expect(screen.queryByRole('button', { name: 'Suggest a code' })).not.toBeInTheDocument();
      await u.selectOptions(screen.getByLabelText('Category'), CAT);
      await waitFor(() => expect(code).toHaveValue('CEM-004'));
      await u.selectOptions(screen.getByLabelText('Category'), TILES);
      await waitFor(() => expect(code).toHaveValue('TIL-001'));
      await u.clear(code);
      await u.type(code, 'MINE-1');
      await u.selectOptions(screen.getByLabelText('Category'), CAT);
      expect(code).toHaveValue('MINE-1');
    });

    it('with the setting off, asks for nothing until Suggest a code is pressed', async () => {
      const mock = open('/items/new', { '/company': reply(200, { autoItemCodes: false }), '/catalog/items/code-suggestion': suggested('CEM-004') });
      const u = userEvent.setup();
      const suggest = await screen.findByRole('button', { name: 'Suggest a code' });
      await u.click(suggest);
      expect(screen.getByLabelText('Category')).toHaveAccessibleDescription('Choose a category.');
      await u.selectOptions(screen.getByLabelText('Category'), CAT);
      expect(callsToPath(mock, '/catalog/items/code-suggestion')).toHaveLength(0);
      await u.click(suggest);
      await waitFor(() => expect(screen.getByLabelText('Item code')).toHaveValue('CEM-004'));
    });

    it('the stores manager turns automatic codes on here, and the chosen category gives the code', async () => {
      const mock = open('/items/new', {
        '/company': reply(200, { autoItemCodes: false }), '/company/item-codes': reply(200, { autoItemCodes: true }), '/catalog/items/code-suggestion': suggested('CEM-004'),
      });
      const u = userEvent.setup();
      await u.selectOptions(await screen.findByLabelText('Category'), CAT);
      const box = screen.getByLabelText('Automatic codes for new items');
      expect(box).not.toBeChecked();
      await u.click(box);
      await waitFor(() => expect(screen.getByLabelText('Item code')).toHaveValue('CEM-004'));
      expect(box).toBeChecked();
      expect(bodyOf(callsTo(mock, '/company/item-codes')[0])).toEqual({ autoItemCodes: true });
      expect(screen.queryByRole('button', { name: 'Suggest a code' })).not.toBeInTheDocument();
    });

    it('a switch that fails says why and stays as it was', async () => {
      open('/items/new', { '/company': reply(200, { autoItemCodes: true }), '/company/item-codes': reply(403, { code: 'FORBIDDEN' }) });
      const u = userEvent.setup();
      const box = await screen.findByLabelText('Automatic codes for new items');
      await u.click(box);
      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(box).toBeChecked();
    });

    it('says so when a code cannot be suggested, and a typed one still saves', async () => {
      open('/items/new', { ...AUTO, '/catalog/items/code-suggestion': reply(500, { code: 'INTERNAL' }), '/catalog/items/same-name': NO_TWIN, '/catalog/items': reply(201, item()) });
      const u = userEvent.setup();
      await u.selectOptions(await screen.findByLabelText('Category'), CAT);
      await waitFor(() => expect(screen.getByLabelText('Item code')).toHaveAccessibleDescription(/A code could not be suggested/));
      await u.type(screen.getByLabelText('Item code'), 'X-1');
      await u.type(screen.getByLabelText('Name (English)'), 'Cement');
      await u.type(screen.getByLabelText('Unit'), 'bag');
      await u.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Items list')).toBeInTheDocument();
    });

    it('puts the next code in when someone else took the one it made', async () => {
      const next = ['CEM-004', 'CEM-005'];
      open('/items/new', {
        ...AUTO, '/catalog/items/code-suggestion': () => suggested(next.shift()!), '/catalog/items/same-name': NO_TWIN,
        '/catalog/items': reply(409, { code: 'ITEM_CODE_TAKEN' }),
      });
      const u = userEvent.setup();
      await u.selectOptions(await screen.findByLabelText('Category'), CAT);
      await waitFor(() => expect(screen.getByLabelText('Item code')).toHaveValue('CEM-004'));
      await u.type(screen.getByLabelText('Name (English)'), 'Cement');
      await u.type(screen.getByLabelText('Unit'), 'bag');
      await u.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(screen.getByLabelText('Item code')).toHaveValue('CEM-005'));
      await waitFor(() => expect(screen.getByLabelText('Item code')).toHaveAccessibleDescription(/here is the next one/));
    });

    async function fillNew(u: ReturnType<typeof userEvent.setup>) {
      await u.type(await screen.findByLabelText('Item code'), 'cem-10');
      await u.type(screen.getByLabelText('Unit'), 'bag');
      await u.selectOptions(screen.getByLabelText('Category'), CAT);
      await u.type(screen.getByLabelText('Name (English)'), 'Cement');
    }

    it('the first Save stops to show who has the name, and Save anyway goes on', async () => {
      const mock = open('/items/new', { '/catalog/items/same-name': TWIN, '/catalog/items': reply(201, item()) });
      const u = userEvent.setup();
      await fillNew(u);
      // Straight to the button, so no blur has asked yet.
      await u.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText(WARNING)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'CEM-09 Cement' })).toHaveAttribute('href', '/items/i9/card');
      expect(callsTo(mock, '/catalog/items')).toHaveLength(0);
      await u.click(screen.getByRole('button', { name: 'Save anyway' }));
      expect(await screen.findByText('Items list')).toBeInTheDocument();
      expect(callsTo(mock, '/catalog/items')).toHaveLength(1);
    });

    it('warns on leaving the name, and the warning goes when the name changes', async () => {
      open('/items/new', { '/catalog/items/same-name': TWIN });
      const u = userEvent.setup();
      await fillNew(u);
      await u.tab();
      expect(await screen.findByText(WARNING)).toBeInTheDocument();
      await u.type(screen.getByLabelText('Name (English)'), ' white');
      expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    });

    it('an edit that keeps its names asks nothing; a new name is asked about without the item itself', async () => {
      const mock = await openEdit({}, { '/catalog/items/same-name': NO_TWIN });
      const u = userEvent.setup();
      const asked = () => callsToPath(mock, '/catalog/items/same-name').map(([url]) => new URL(String(url), 'http://x').search);
      await u.type(screen.getByLabelText('Unit'), 's');
      await u.tab();
      expect(asked()).toEqual([]);
      await u.type(screen.getByLabelText('Name (English)'), ' white');
      await u.tab();
      await waitFor(() => expect(asked()).toEqual(['?nameEn=Cement+white&excludeId=i1']));
      expect(screen.queryByRole('button', { name: 'Suggest a code' })).not.toBeInTheDocument();
    });
  });

  describe('a new unit on an item with movements (D-236)', () => {
    const WARNING = /50 bag becomes 50 ton/;
    const changeUnit = async (u: ReturnType<typeof userEvent.setup>, to: string) => {
      await u.clear(screen.getByLabelText('Unit'));
      await u.type(screen.getByLabelText('Unit'), to);
      await u.click(screen.getByRole('button', { name: 'Save' }));
    };

    it('the first Save stops to say nothing is converted, and Save anyway goes on', async () => {
      const mock = await openEdit({ hasMovements: true });
      const u = userEvent.setup();
      await changeUnit(u, 'ton');
      expect(await screen.findByText(WARNING)).toBeInTheDocument();
      expect(patches(mock)).toHaveLength(0);
      await u.click(screen.getByRole('button', { name: 'Save anyway' }));
      expect(await screen.findByText('Items list')).toBeInTheDocument();
      expect(bodyOf(patches(mock)[0])).toMatchObject({ unit: 'ton' });
    });

    it.each([['no movements yet', { hasMovements: false }, 'ton'], ['only the case changes', { hasMovements: true }, 'Bag']])('asks nothing when %s', async (_name, over, to) => {
      const mock = await openEdit(over);
      await changeUnit(userEvent.setup(), to);
      expect(await screen.findByText('Items list')).toBeInTheDocument();
      expect(patches(mock)).toHaveLength(1);
    });
  });

  describe('required marks, blur validation and the error summary (M22 Task 2)', () => {
    const GENERIC = 'Some details need another look. Check the fields and try again.';
    const CODE_TOO_LONG = 'An item code is at most 50 characters.';
    const NEEDS_CATEGORY = 'Choose a category.';
    const NEEDS_UNIT = 'Enter a unit, such as bag or m³.';

    it('marks code, category and unit as required, and nothing else', async () => {
      open('/items/new', {});
      await screen.findByLabelText('Item code');
      for (const name of ['Item code', 'Category', 'Unit']) {
        expect(screen.getByLabelText(name)).toHaveAttribute('aria-required', 'true');
      }
      for (const name of ['Name (English)', 'Name (Arabic)', 'Minimum quantity']) {
        expect(screen.getByLabelText(name)).not.toHaveAttribute('aria-required');
      }
      expect(screen.getAllByText('(required)')).toHaveLength(3);
    });

    it('shows the code error on blur after typing an invalid code, with the submit\'s text', async () => {
      open('/items/new', {});
      const u = userEvent.setup();
      await u.type(await screen.findByLabelText('Item code'), 'x'.repeat(51));
      // Nothing before the blur.
      expect(screen.getByLabelText('Item code')).not.toHaveAccessibleDescription(new RegExp(CODE_TOO_LONG));
      await u.tab();
      expect(screen.getByLabelText('Item code')).toHaveAccessibleDescription(new RegExp(CODE_TOO_LONG));
      expect(screen.getByLabelText('Item code')).toBeInvalid();
      // No summary from a blur.
      expect(screen.queryByRole('heading', { level: 2, name: /Fix \d+ problem/ })).not.toBeInTheDocument();
    });

    it('an error goes at the keystroke that fixes it, and a blur toward the Save button adds none (the click must not be lost to a layout shift)', async () => {
      open('/items/new', {});
      const u = userEvent.setup();
      const code = await screen.findByLabelText('Item code');
      await u.type(code, 'x'.repeat(51));
      await u.tab();
      expect(code).toBeInvalid();
      await u.clear(code);
      await u.type(code, 'cem-01');
      expect(code).toBeValid();
      await u.type(code, 'x'.repeat(51));
      fireEvent.focusOut(code, { relatedTarget: screen.getByRole('button', { name: 'Save' }) });
      expect(code).toBeValid();
      // Control: the same blur anywhere else shows it.
      fireEvent.focusOut(code, { relatedTarget: null });
      await waitFor(() => expect(code).toBeInvalid());
    });

    it('tabbing past an untouched field shows no error', async () => {
      open('/items/new', {});
      const u = userEvent.setup();
      await u.click(await screen.findByLabelText('Item code'));
      await u.tab();
      await u.tab();
      await u.tab();
      await u.tab();
      expect(screen.getByLabelText('Item code')).toBeValid();
      expect(screen.getByLabelText('Unit')).toBeValid();
      expect(screen.getByLabelText('Category')).toBeValid();
      expect(screen.queryByText(GENERIC)).not.toBeInTheDocument();
    });

    it('blur keeps a server error until the field changes', async () => {
      open('/items/new', { '/catalog/items': reply(409, { code: 'ITEM_CODE_TAKEN' }) });
      const u = userEvent.setup();
      await u.type(await screen.findByLabelText('Item code'), 'cem-01');
      await u.type(screen.getByLabelText('Unit'), 'bag');
      await u.selectOptions(screen.getByLabelText('Category'), CAT);
      await u.type(screen.getByLabelText('Name (English)'), 'Cement');
      await u.click(screen.getByRole('button', { name: 'Save' }));
      const taken = /Another item already uses this code\. Choose a different one\./;
      await waitFor(() => expect(screen.getByLabelText('Item code')).toHaveAccessibleDescription(taken));

      // Focus into the code and out again without editing: the server's answer stays.
      await u.click(screen.getByLabelText('Item code'));
      await u.tab();
      expect(screen.getByLabelText('Item code')).toHaveAccessibleDescription(taken);

      // Edited, then blurred: replaced by the client's result (a valid code, so no error).
      await u.type(screen.getByLabelText('Item code'), '2');
      await u.tab();
      expect(screen.getByLabelText('Item code')).not.toHaveAccessibleDescription(taken);
      expect(screen.getByLabelText('Item code')).toBeValid();
    });

    /** Everything but the names, for the tests about the pair alone. */
    async function fillAllButNames(u: ReturnType<typeof userEvent.setup>) {
      await u.type(await screen.findByLabelText('Item code'), 'cem-01');
      await u.type(screen.getByLabelText('Unit'), 'bag');
      await u.selectOptions(screen.getByLabelText('Category'), CAT);
    }

    it('blur on one name does not raise the names-pair error', async () => {
      open('/items/new', {});
      const u = userEvent.setup();
      await fillAllButNames(u);
      const nameEn = screen.getByLabelText('Name (English)');
      await u.type(nameEn, 'a');
      await u.clear(nameEn);
      await u.tab();
      expect(screen.queryByText(NAMES_MESSAGE)).not.toBeInTheDocument();
      expect(nameEn).toBeValid();
      // Control: the submit raises it.
      await u.click(screen.getByRole('button', { name: 'Save' }));
      expect((await screen.findAllByText(NAMES_MESSAGE)).length).toBeGreaterThan(0);
    });

    it('a blur on a name clears the pair error once that name is filled', async () => {
      open('/items/new', {});
      const u = userEvent.setup();
      await fillAllButNames(u);
      await u.click(screen.getByRole('button', { name: 'Save' }));
      expect((await screen.findAllByText(NAMES_MESSAGE)).length).toBeGreaterThan(0);
      await u.type(screen.getByLabelText('Name (English)'), 'Cement');
      await u.tab();
      expect(screen.queryByText(NAMES_MESSAGE)).not.toBeInTheDocument();
    });

    it('a failed submit shows a summary that takes focus and links each field', async () => {
      const mock = open('/items/new', {});
      const u = userEvent.setup();
      await u.type(await screen.findByLabelText('Item code'), 'cem-01');
      await u.type(screen.getByLabelText('Name (English)'), 'Cement');
      await u.click(screen.getByRole('button', { name: 'Save' }));

      const heading = await screen.findByRole('heading', { name: 'Fix 2 problems before saving' });
      const summary = heading.parentElement!;
      await waitFor(() => expect(summary).toHaveFocus());
      const links = within(summary).getAllByRole('link');
      expect(links.map((l) => l.textContent)).toEqual([NEEDS_CATEGORY, NEEDS_UNIT]);
      expect(callsTo(mock, '/catalog/items')).toHaveLength(0);

      // Form order: category, then unit.
      await u.click(links[1]!);
      expect(document.getElementById('item-unit')).toHaveFocus();
      await u.click(links[0]!);
      expect(screen.getByLabelText('Category')).toHaveFocus();
    });

    it("shows a missing category as the select's own error", async () => {
      open('/items/new', {});
      const u = userEvent.setup();
      await u.type(await screen.findByLabelText('Item code'), 'cem-01');
      await u.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(screen.getByLabelText('Category')).toHaveAttribute('aria-invalid', 'true'));
      expect(screen.getByLabelText('Category')).toHaveAccessibleDescription(NEEDS_CATEGORY);
    });

    it('renders the summary in Arabic', async () => {
      await setLocale('ar');
      open('/items/new', {});
      const u = userEvent.setup();
      await screen.findByLabelText('رمز الصنف');
      await u.click(screen.getByRole('button', { name: STALE_TEXT.ar.save }));
      // Code, a name, category and unit are missing.
      const heading = await screen.findByRole('heading', { name: 'أصلح 4 مشكلات قبل الحفظ' });
      await waitFor(() => expect(heading.parentElement).toHaveFocus());
      expect(screen.getAllByText('(مطلوب)')).toHaveLength(3);
    });
  });

    describe('specific messages (M23 Task 12)', () => {
      const typeThenClear = async (u: ReturnType<typeof userEvent.setup>, label: string) => {
        const input = await screen.findByLabelText(label);
        await u.type(input, 'x');
        await u.clear(input);
        await u.tab();
        return input;
      };

      it('the schema raises the codes the messages are keyed on', () => {
        const codes = (body: Record<string, unknown>) =>
          Object.fromEntries(
            (createItemSchema.safeParse({ code: 'A', nameEn: 'N', categoryId: CAT, unit: 'bag', ...body }).error?.issues ?? []).map((i) => [String(i.path[0]), i.code]),
          );
        expect(codes({ code: '' })).toMatchObject({ code: 'too_small' });
        expect(codes({ code: 'x'.repeat(51) })).toMatchObject({ code: 'too_big' });
        expect(codes({ nameEn: 'x'.repeat(121) })).toMatchObject({ nameEn: 'too_big' });
        expect(codes({ unit: '' })).toMatchObject({ unit: 'too_small' });
        expect(codes({ unit: 'x'.repeat(31) })).toMatchObject({ unit: 'too_big' });
        expect(codes({ categoryId: '' }).categoryId).toBeDefined();
        expect(codes({ minQty: '1.2345' }).minQty).toBeDefined();
      });

      it('a blurred empty code says to enter an item code', async () => {
        open('/items/new', {});
        const input = await typeThenClear(userEvent.setup(), 'Item code');
        expect(input).toHaveAccessibleDescription(/Enter an item code\./);
      });

      it('a code over 50 characters says the limit', async () => {
        open('/items/new', {});
        const u = userEvent.setup();
        await u.click(await screen.findByLabelText('Item code'));
        await u.paste('x'.repeat(51));
        await u.tab();
        expect(screen.getByLabelText('Item code')).toHaveAccessibleDescription(/An item code is at most 50 characters\./);
      });

      it('a name over 120 characters says the limit', async () => {
        open('/items/new', {});
        const u = userEvent.setup();
        await u.click(await screen.findByLabelText('Name (English)'));
        await u.paste('x'.repeat(121));
        await u.tab();
        expect(screen.getByLabelText('Name (English)')).toHaveAccessibleDescription(/A name is at most 120 characters\./);
      });

      it('a unit left empty says to enter a unit', async () => {
        open('/items/new', {});
        const input = await typeThenClear(userEvent.setup(), 'Unit');
        expect(input).toHaveAccessibleDescription(/Enter a unit, such as bag or m³\./);
      });

      it('a bad minimum says how many decimals', async () => {
        open('/items/new', {});
        const u = userEvent.setup();
        await u.type(await screen.findByLabelText('Minimum quantity'), '1.2345');
        await u.tab();
        expect(screen.getByLabelText('Minimum quantity')).toHaveAccessibleDescription(/Enter 0 or more, with at most 3 decimal places\./);
      });

      it('no category says to choose one, on submit', async () => {
        open('/items/new', {});
        const u = userEvent.setup();
        await u.type(await screen.findByLabelText('Item code'), 'cem-01');
        await u.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(screen.getByLabelText('Category')).toHaveAccessibleDescription('Choose a category.'));
      });

      it("the server's 422 on unit shows the same specific text", async () => {
        await openEdit({}, {
          '/catalog/items/i1': (init) =>
            init.method === 'PATCH'
              ? reply(422, { code: 'VALIDATION_FAILED', details: { fields: [{ path: 'unit', code: 'too_small' }] } })
              : reply(200, item()),
        });
        // The form is valid, so the PATCH goes out and the 422 comes back.
        await userEvent.setup().click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(screen.getByLabelText('Unit')).toHaveAccessibleDescription(/Enter a unit, such as bag or m³\./));
      });

      it('the summary lists the specific messages', async () => {
        open('/items/new', {});
        await userEvent.setup().click(await screen.findByRole('button', { name: 'Save' }));
        const heading = await screen.findByRole('heading', { name: 'Fix 4 problems before saving' });
        expect(within(heading.parentElement!).getAllByRole('link').map((l) => l.textContent)).toEqual([
          'Enter an item code.', NAMES_MESSAGE, 'Choose a category.', 'Enter a unit, such as bag or m³.',
        ]);
      });

      it('the Arabic text is used in Arabic', async () => {
        await setLocale('ar');
        open('/items/new', {});
        await userEvent.setup().click(await screen.findByRole('button', { name: STALE_TEXT.ar.save }));
        const heading = await screen.findByRole('heading', { name: 'أصلح 4 مشكلات قبل الحفظ' });
        expect(within(heading.parentElement!).getAllByRole('link').map((l) => l.textContent)).toEqual([
          'أدخل رمز الصنف.', NAMES_MESSAGE_AR, 'اختر فئة.', 'أدخل الوحدة، مثل كيس أو م³.',
        ]);
      });
    });

  describe('the item code', () => {
    it('disables the code field once the item has movements', async () => {
      await openEdit({ hasMovements: true });
      expect(screen.getByLabelText('Item code')).toBeDisabled();
      expect(screen.getByLabelText('Item code')).toHaveAccessibleDescription(/locked because this item has movements/);
    });

    it('leaves the code field editable while the item has no movements', async () => {
      // Control for the test above: without it, a field that is always disabled passes.
      await openEdit({ hasMovements: false });
      expect(screen.getByLabelText('Item code')).toBeEnabled();
    });

    it('leaves the code field editable when the API sends no hasMovements signal', async () => {
      // The disabled field is a courtesy; the API's ITEM_CODE_IMMUTABLE is the guarantee.
      const withoutSignal: Record<string, unknown> = item();
      delete withoutSignal.hasMovements;
      await openEdit({}, { '/catalog/items/i1': reply(200, withoutSignal) });
      expect(screen.getByLabelText('Item code')).toBeEnabled();
    });

    it('does not ask for the item card: that endpoint replays the whole ledger', async () => {
      // A stubApi path with no handler throws, so a card request would fail this test loudly.
      const mock = await openEdit({ hasMovements: true });
      expect(mock.mock.calls.some(([url]) => String(url).includes('/card'))).toBe(false);
    });

    it('does not send a locked code back to the API', async () => {
      const mock = await openEdit({ hasMovements: true });
      expect(screen.getByLabelText('Item code')).toBeDisabled();
      const u = userEvent.setup();
      await u.clear(screen.getByLabelText('Unit'));
      await u.type(screen.getByLabelText('Unit'), 'tonne');
      await u.click(screen.getByRole('button', { name: 'Save' }));
      await u.click(await screen.findByRole('button', { name: 'Save anyway' }));
      await screen.findByText('Items list');
      expect(bodyOf(patches(mock)[0])).not.toHaveProperty('code');
      expect(bodyOf(patches(mock)[0])).toMatchObject({ unit: 'tonne' });
    });

    it('locks the field and explains it when the API refuses with ITEM_CODE_IMMUTABLE', async () => {
      // The item said it has no movements; the server disagrees. The server is the guard.
      await openEdit({}, {
        '/catalog/items/i1': (init) => (init.method === 'PATCH' ? reply(409, { code: 'ITEM_CODE_IMMUTABLE' }) : reply(200, item())),
      });
      const u = userEvent.setup();
      await u.clear(screen.getByLabelText('Item code'));
      await u.type(screen.getByLabelText('Item code'), 'CEM-02');
      await u.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(screen.getByLabelText('Item code')).toBeDisabled());
      expect(screen.getByLabelText('Item code')).toHaveAccessibleDescription(/cannot change once the item has movements/);
      // A locked field must show the stored code, not the rejected one it was refused for.
      expect(screen.getByLabelText('Item code')).toHaveValue('CEM-01');
    });
  });

  describe('moving between routes inside one mounted form', () => {
    const I2 = item({ id: 'i2', code: 'REB-02', nameEn: 'Rebar', nameAr: null, unit: 'tonne' });

    /** i2 answers only once released, so the test can look at the form while it is still loading. */
    function gatedSecondItem() {
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const answers: Record<string, () => Promise<unknown>> = {
        '/auth/refresh': async () => session,
        '/catalog/categories': async () => CATEGORIES,
        '/catalog/items/i1': async () => reply(200, item()),
        '/catalog/items/i2': async () => { await gate; return reply(200, I2); },
      };
      const requests: { url: string; method?: string; body?: string }[] = [];
      vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
        const path = Object.keys(answers).find((p) => String(url).endsWith(p));
        if (!path) throw new Error(`unexpected request to ${String(url)}`);
        requests.push({ url: String(url), method: init.method, body: init.body as string | undefined });
        return answers[path]!();
      }));
      return { release, requests };
    }

    function mount() {
      render(
        <AuthProvider>
          <MemoryRouter initialEntries={['/items/i1/edit']}>
            <Routes>
              <Route path="/items/new" element={<ItemForm />} />
              <Route path="/items/:id/edit" element={<ItemForm />} />
            </Routes>
            <Jump to="/items/i2/edit" label="Jump to i2" />
            <Jump to="/items/new" label="Jump to new" />
          </MemoryRouter>
        </AuthProvider>,
      );
    }

    it('never shows the previous item under the new id, and saves the new item with its own values', async () => {
      const { release, requests } = gatedSecondItem();
      mount();
      expect(await screen.findByLabelText('Item code')).toHaveValue('CEM-01');
      await userEvent.setup().click(screen.getByRole('button', { name: 'Jump to i2' }));

      // While i2 is loading there must be no form at all: a form here would carry i1's values.
      expect(screen.queryByLabelText('Item code')).not.toBeInTheDocument();
      release();
      await waitFor(() => expect(screen.getByLabelText('Item code')).toHaveValue('REB-02'));
      expect(screen.getByLabelText('Unit')).toHaveValue('tonne');

      await userEvent.setup().click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(requests.some((r) => r.method === 'PATCH')).toBe(true));
      const patch = requests.find((r) => r.method === 'PATCH')!;
      expect(patch.url).toMatch(/\/catalog\/items\/i2$/);
      expect(JSON.parse(patch.body!)).toMatchObject({ unit: 'tonne', nameEn: 'Rebar' });
    });

    it('opens a blank create form after an edit, not one pre-filled from the last item', async () => {
      gatedSecondItem();
      mount();
      expect(await screen.findByLabelText('Item code')).toHaveValue('CEM-01');
      await userEvent.setup().click(screen.getByRole('button', { name: 'Jump to new' }));
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Add item', level: 1 })).toBeInTheDocument());
      expect(screen.getByLabelText('Item code')).toHaveValue('');
      expect(screen.getByLabelText('Name (English)')).toHaveValue('');
      expect(screen.getByLabelText('Unit')).toHaveValue('');
    });
  });

  describe('the minimum quantity', () => {
    it('sends null when the field is blanked, so the minimum is actually cleared', async () => {
      const mock = await openEdit({ minQty: '5.000' });
      expect(screen.getByLabelText('Minimum quantity')).toHaveValue('5.000');
      const u = userEvent.setup();
      await u.clear(screen.getByLabelText('Minimum quantity'));
      await u.click(screen.getByRole('button', { name: 'Save' }));
      await screen.findByText('Items list');
      // An omitted field would mean "unchanged" and the old minimum would silently stay.
      expect(bodyOf(patches(mock)[0])).toMatchObject({ minQty: null });
    });

    it('sends the typed value when it is changed (the control for the clear)', async () => {
      const mock = await openEdit({ minQty: '5.000' });
      const u = userEvent.setup();
      await u.clear(screen.getByLabelText('Minimum quantity'));
      await u.type(screen.getByLabelText('Minimum quantity'), '8');
      await u.click(screen.getByRole('button', { name: 'Save' }));
      await screen.findByText('Items list');
      expect(bodyOf(patches(mock)[0])).toMatchObject({ minQty: '8' });
    });
  });

  describe('clearing a name', () => {
    it('sends a cleared name to the API as a clear, and succeeds while the other name remains', async () => {
      const mock = await openEdit({}, {});
      const u = userEvent.setup();
      await u.clear(screen.getByLabelText('Name (Arabic)'));
      await u.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Items list')).toBeInTheDocument();
      // null clears; an omitted field would mean "unchanged" and leave the wrong name in place.
      expect(bodyOf(patches(mock)[0])).toMatchObject({ nameAr: null, nameEn: 'Cement' });
    });

    it('shows the name message when the server refuses to clear the last name (field named)', async () => {
      // The real shape: the CHECK-derived 422 names nameEn whichever name was cleared.
      const mock = await openEdit({ nameAr: null }, {
        '/catalog/items/i1': (init) => (init.method === 'PATCH' ? NAME_422 : reply(200, item({ nameAr: null }))),
      });
      const u = userEvent.setup();
      await u.clear(screen.getByLabelText('Name (English)'));
      await u.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findAllByText(NAMES_MESSAGE)).toHaveLength(2);
      // The message is tied to both inputs, not just printed below them.
      for (const name of ['Name (English)', 'Name (Arabic)']) {
        expect(screen.getByLabelText(name)).toBeInvalid();
        expect(screen.getByLabelText(name)).toHaveAccessibleDescription(new RegExp(NAMES_MESSAGE));
      }
      expect(screen.getByLabelText('Unit')).toBeValid();
      expect(patches(mock)).toHaveLength(1);
      expect(bodyOf(patches(mock)[0])).toMatchObject({ nameEn: null });
      expect(screen.queryByText('Items list')).not.toBeInTheDocument();
    });

    it('shows the same message when the last name was the Arabic one, though the server names nameEn', async () => {
      await openEdit({ nameEn: null }, {
        '/catalog/items/i1': (init) => (init.method === 'PATCH' ? NAME_422 : reply(200, item({ nameEn: null }))),
      });
      const u = userEvent.setup();
      await u.clear(screen.getByLabelText('Name (Arabic)'));
      await u.click(screen.getByRole('button', { name: 'Save' }));
      expect((await screen.findAllByText(NAMES_MESSAGE)).length).toBeGreaterThan(0);
    });

    it('falls back to a form-level message when a 422 names no field', async () => {
      // A domain 422 is not guaranteed to carry details.fields: the form must still say something.
      await openEdit({ nameAr: null }, {
        '/catalog/items/i1': (init) =>
          init.method === 'PATCH' ? reply(422, { code: 'VALIDATION_FAILED' }) : reply(200, item({ nameAr: null })),
      });
      const u = userEvent.setup();
      await u.clear(screen.getByLabelText('Name (English)'));
      await u.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Some details need another look. Check the fields and try again.');
      expect(screen.queryByText(NAMES_MESSAGE)).not.toBeInTheDocument();
    });

    it('puts a 422 on another field against that field, not on the names', async () => {
      await openEdit({}, {
        '/catalog/items/i1': (init) =>
          init.method === 'PATCH'
            ? reply(422, { code: 'VALIDATION_FAILED', details: { fields: [{ path: 'unit', code: 'too_big' }] } })
            : reply(200, item()),
      });
      await userEvent.setup().click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(screen.getByLabelText('Unit')).toHaveAccessibleDescription(/A unit is at most 30 characters\./));
      expect(screen.queryByText(NAMES_MESSAGE)).not.toBeInTheDocument();
    });
  });

  describe('expiry and per-project minimums', () => {
    const MINS = '/items/i1/project-settings';
    const rows = (a: string | null, b: string | null) => reply(200, [
      { projectId: P1, projectName: 'Westlands', minQty: a },
      { projectId: P2, projectName: 'Karen', minQty: b },
    ]);
    const puts = (mock: ReturnType<typeof stubApi>) => callsTo(mock, MINS).filter(([, init]) => init?.method === 'PUT');

    it('saves the tracks-expiry box on an edit', async () => {
      const mock = await openEdit({}, { [MINS]: rows(null, null) });
      const u = userEvent.setup();
      await u.click(screen.getByLabelText('Tracks expiry'));
      await u.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(patches(mock)).toHaveLength(1));
      expect(bodyOf(patches(mock)[0])).toMatchObject({ tracksExpiry: true });
    });

    it('per-project minimum saves and clears', async () => {
      const mock = await openEdit({}, {
        [MINS]: (init) => {
          if (init.method !== 'PUT') return rows(null, '4');
          const sent = JSON.parse(init.body as string) as { projectId: string; minQty: string | null };
          return reply(200, { ...sent, itemId: 'i1' });
        },
      });
      const u = userEvent.setup();
      const westlands = await screen.findByLabelText('Minimum for Westlands');
      expect(await screen.findByLabelText('Minimum for Karen')).toHaveValue('4');
      await u.type(westlands, '12.5');
      await u.click(screen.getByRole('button', { name: 'Save minimum for Westlands' }));
      await waitFor(() => expect(puts(mock)).toHaveLength(1));
      expect(bodyOf(puts(mock)[0])).toEqual({ projectId: P1, minQty: '12.5' });
      expect(await screen.findByText('Saved.')).toBeInTheDocument();

      await u.clear(screen.getByLabelText('Minimum for Karen'));
      await u.click(screen.getByRole('button', { name: 'Save minimum for Karen' }));
      await waitFor(() => expect(puts(mock)).toHaveLength(2));
      expect(bodyOf(puts(mock)[1])).toEqual({ projectId: P2, minQty: null });
    });

    it('non-SM sees no per-project table', async () => {
      const mock = open('/items/i1/edit', { '/catalog/items/i1': reply(200, item()) }, sessionFor('MANAGEMENT'));
      await screen.findByLabelText('Item code');
      expect(screen.queryByText('Minimum per project')).not.toBeInTheDocument();
      expect(callsTo(mock, MINS)).toHaveLength(0);
    });
  });
});

describe('ItemForm details (D-237)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('editing notes of several lines keeps the line breaks', async () => {
    const mock = await openEdit({ notes: 'First line\nSecond line\nThird line' });
    const u = userEvent.setup();
    await u.type(screen.getByLabelText('Notes'), '!');
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Items list');
    expect(bodyOf(patches(mock)[0])).toMatchObject({ notes: 'First line\nSecond line\nThird line!' });
  });

  it('an edit sends only the details that changed, and null for one that was cleared', async () => {
    const mock = await openEdit({ dimensions: '60 x 60', pcsPerBox: 4, notes: 'Matt' });
    const u = userEvent.setup();
    expect(screen.getByLabelText('Dimensions')).toHaveValue('60 x 60');
    await u.clear(screen.getByLabelText('Notes'));
    await u.clear(screen.getByLabelText('Pieces per box'));
    await u.type(screen.getByLabelText('Pieces per box'), '٦');
    await u.type(screen.getByLabelText('m² per box'), '1.44');
    await u.type(screen.getByLabelText('Picture link'), 'https://example.com/a.png');
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Items list');
    const body = bodyOf(patches(mock)[0]) as Record<string, unknown>;
    expect(body).toMatchObject({ notes: null, pcsPerBox: 6, m2PerBox: '1.44', imageUrl: 'https://example.com/a.png' });
    expect(body).not.toHaveProperty('dimensions');
  });

  it.each([
    ['Picture link', 'javascript:alert(1)', 'Enter a web address that starts with https:// or http://.'],
    ['Pieces per box', '2.5', 'Enter a whole number from 1 to 100,000.'],
    ['m² per box', '0', 'Enter more than 0, with at most 3 decimal places.'],
  ])('%s refuses %s beside the field and sends nothing', async (label, value, message) => {
    const mock = await openEdit({});
    const u = userEvent.setup();
    await u.type(screen.getByLabelText(label), value);
    await u.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findAllByText(message)).length).toBeGreaterThan(0);
    expect(patches(mock)).toHaveLength(0);
  });
});

describe('ItemForm custom fields (D-035)', () => {
  const FIELDS = reply(200, [
    { id: 'f1', entity: 'ITEM', key: 'brand', labelEn: 'Brand', labelAr: null, type: 'TEXT', required: false, options: [], active: true, sortOrder: 0 },
    { id: 'f2', entity: 'ITEM', key: 'retired', labelEn: 'Retired', labelAr: null, type: 'TEXT', required: false, options: [], active: false, sortOrder: 1 },
  ]);
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('an edit starts from the stored value, sends a cleared one as null, and never touches an inactive field', async () => {
    const mock = await openEdit({ customFields: { brand: 'Bamburi', retired: 'x' } }, { '/custom-fields?entity=ITEM': FIELDS, '/catalog/items/i1': reply(200, item({ customFields: { brand: 'Bamburi', retired: 'x' } })) });
    const u = userEvent.setup();
    const brand = await screen.findByLabelText('Brand');
    expect(brand).toHaveValue('Bamburi');
    expect(screen.queryByLabelText('Retired')).not.toBeInTheDocument();
    await u.clear(brand);
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(patches(mock)).toHaveLength(1));
    expect(bodyOf(patches(mock)[0]).customFields).toEqual({ brand: null });
  });

  it('an edit that leaves the custom fields alone sends no customFields, so a newly required blank field cannot block it', async () => {
    const mock = await openEdit({}, {
      '/custom-fields?entity=ITEM': reply(200, [
        { id: 'f1', entity: 'ITEM', key: 'brand', labelEn: 'Brand', labelAr: null, type: 'TEXT', required: true, options: [], active: true, sortOrder: 0 },
      ]),
    });
    const u = userEvent.setup();
    await screen.findByLabelText('Brand');
    await u.type(screen.getByLabelText('Unit'), 's');
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(patches(mock)).toHaveLength(1));
    expect(bodyOf(patches(mock)[0])).not.toHaveProperty('customFields');
  });

  it('shows a CUSTOM_FIELD_INVALID reason under the field', async () => {
    await openEdit({}, {
      '/custom-fields?entity=ITEM': FIELDS,
      '/catalog/items/i1': (init) => (init.method === 'PATCH'
        ? reply(422, { code: 'CUSTOM_FIELD_INVALID', details: { fields: [{ key: 'brand', reason: 'TYPE' }] } })
        : reply(200, item())),
    });
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Brand'), 'x');
    await u.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('This value is not the right kind for the field.')).toBeInTheDocument();
  });

  it('editing one of two active values sends both, so the server does not drop the other', async () => {
    const mock = await openEdit({ customFields: { brand: 'Bamburi', size: '50kg' } }, {
      '/custom-fields?entity=ITEM': reply(200, [
        { id: 'f1', entity: 'ITEM', key: 'brand', labelEn: 'Brand', labelAr: null, type: 'TEXT', required: false, options: [], active: true, sortOrder: 0 },
        { id: 'f3', entity: 'ITEM', key: 'size', labelEn: 'Size', labelAr: null, type: 'TEXT', required: true, options: [], active: true, sortOrder: 1 },
      ]),
      '/catalog/items/i1': reply(200, item({ customFields: { brand: 'Bamburi', size: '50kg' } })),
    });
    const u = userEvent.setup();
    const brand = await screen.findByLabelText('Brand');
    await u.clear(brand);
    await u.type(brand, 'Savannah');
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(patches(mock)).toHaveLength(1));
    expect(bodyOf(patches(mock)[0]).customFields).toEqual({ brand: 'Savannah', size: '50kg' });
  });

  it('a refusal for a key the form does not render shows a form-level error', async () => {
    await openEdit({}, {
      '/custom-fields?entity=ITEM': reply(200, []),
      '/catalog/items/i1': (init) => (init.method === 'PATCH'
        ? reply(422, { code: 'CUSTOM_FIELD_INVALID', details: { fields: [{ key: 'brand', reason: 'REQUIRED' }] } })
        : reply(200, item())),
    });
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Unit'), 's');
    await u.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Some custom field values are not valid. Check them and try again.')).toBeInTheDocument();
  });
});

describe('ItemForm stale saves (O8, D-128)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it.each(['en', 'ar'] as const)('on STALE_WRITE offers reload (%s)', async (locale) => {
    await setLocale(locale);
    const text = STALE_TEXT[locale];
    let reads = 0;
    const mock = open('/items/i1/edit', {
      '/items/i1/project-settings': reply(200, []),
      '/catalog/items/i1': (init) => {
        if (init.method === 'PATCH') return reply(409, staleBody(item({ unit: 'sack', version: 6 })));
        reads += 1;
        return reply(200, reads === 1 ? item({ version: 5 }) : item({ unit: 'sack', version: 6 }));
      },
    });
    const u = userEvent.setup();
    const unit = await screen.findByDisplayValue('bag');
    await u.clear(unit);
    await u.type(unit, 'box');
    await u.click(screen.getByRole('button', { name: text.save }));

    expect(await screen.findByText(text.message)).toBeInTheDocument();
    expect(bodyOf(patches(mock)[0])).toMatchObject({ unit: 'box', version: 5 });
    // Refused, the form stays where it was: no navigation to the list.
    expect(screen.queryByText('Items list')).not.toBeInTheDocument();

    await u.click(screen.getByRole('button', { name: text.reload }));
    // The item is read again and the form shows what is saved now, at its new version.
    expect(await screen.findByDisplayValue('sack')).toBeInTheDocument();
    expect(screen.queryByText(text.message)).not.toBeInTheDocument();
    expect(reads).toBe(2);
    await u.click(screen.getByRole('button', { name: text.save }));
    await waitFor(() => expect(patches(mock)).toHaveLength(2));
    expect(bodyOf(patches(mock)[1])).toMatchObject({ unit: 'sack', version: 6 });
  });

  it('a Reload of the item keeps the per-project minimums typed but not saved', async () => {
    await setLocale('en');
    let reads = 0;
    let minReads = 0;
    open('/items/i1/edit', {
      '/items/i1/project-settings': () => {
        minReads += 1;
        return reply(200, [{ projectId: P1, projectName: 'Westlands', minQty: null, version: 0 }]);
      },
      '/catalog/items/i1': (init) => {
        if (init.method === 'PATCH') return reply(409, staleBody(item({ unit: 'sack', version: 6 })));
        reads += 1;
        return reply(200, reads === 1 ? item({ version: 5 }) : item({ unit: 'sack', version: 6 }));
      },
    });
    const u = userEvent.setup();
    const westlands = await screen.findByLabelText('Minimum for Westlands');
    await u.type(westlands, '12');
    await u.click(screen.getByRole('button', { name: STALE_TEXT.en.save }));
    await u.click(await screen.findByRole('button', { name: STALE_TEXT.en.reload }));
    expect(await screen.findByDisplayValue('sack')).toBeInTheDocument();
    // The item form was rebuilt from the new version; the minimum table was not, and was not read again.
    expect(screen.getByLabelText('Minimum for Westlands')).toHaveValue('12');
    expect(minReads).toBe(1);
  });
});

/** M22 Task 5: the leave guard needs a data router, which the MemoryRouter tests above do not have. */
describe('ItemForm unsaved changes (M22 Task 5)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  function openInDataRouter(handlers: Parameters<typeof stubApi>[0]) {
    const mock = stubApi({ '/auth/refresh': session, '/catalog/categories': CATEGORIES, ...handlers });
    const router = createMemoryRouter(
      [
        { path: '/items/new', element: <ItemForm /> },
        { path: '/items', element: <p>Items list</p> },
      ],
      { initialEntries: ['/items/new'] },
    );
    render(<AuthProvider><RouterProvider router={router} /></AuthProvider>);
    return mock;
  }

  it('asks before leaving with unsaved input', async () => {
    openInDataRouter({});
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Item code'), 'cem-01');
    await u.click(screen.getByRole('link', { name: 'Cancel' }));
    expect(await screen.findByRole('dialog', { name: 'Leave this page?' })).toBeInTheDocument();
    expect(screen.queryByText('Items list')).not.toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Leave without saving' }));
    expect(await screen.findByText('Items list')).toBeInTheDocument();
  });

  it('does not ask after a field whose key is "constructor" was typed in and cleared', async () => {
    openInDataRouter({
      '/custom-fields?entity=ITEM': reply(200, [
        { id: 'f1', entity: 'ITEM', key: 'constructor', labelEn: 'Constructor', labelAr: null, type: 'TEXT', required: false, options: [], active: true, sortOrder: 0 },
      ]),
    });
    const u = userEvent.setup();
    const field = await screen.findByLabelText('Constructor');
    await u.type(field, 'A');
    await u.clear(field);
    await u.click(screen.getByRole('link', { name: 'Cancel' }));
    expect(await screen.findByText('Items list')).toBeInTheDocument();
  });

  it('does not ask when nothing was changed', async () => {
    openInDataRouter({});
    await screen.findByLabelText('Item code');
    await userEvent.click(screen.getByRole('link', { name: 'Cancel' }));
    expect(await screen.findByText('Items list')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('saves and moves on without asking', async () => {
    const mock = openInDataRouter({ '/catalog/items': reply(201, item()) });
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Item code'), 'cem-01');
    await u.type(screen.getByLabelText('Name (English)'), 'Cement');
    await u.type(screen.getByLabelText('Unit'), 'bag');
    await u.selectOptions(await screen.findByLabelText('Category'), CAT);
    await u.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Items list')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(callsTo(mock, '/catalog/items')).toHaveLength(1);
  });
});
