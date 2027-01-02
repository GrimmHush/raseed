import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FieldDefinitionDto } from '@raseed/shared';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { reply, stubApi } from '../test/stubApi';
import { CustomFieldInputs, customFieldPairs, customFieldsBody, type CustomFieldIssue } from './CustomFieldInputs';

const session = reply(200, {
  accessToken: 't',
  user: { id: 'u', name: 'S', role: 'STORES_MANAGER', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'Co', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
});

const def = (over: Partial<FieldDefinitionDto>): FieldDefinitionDto => ({
  id: over.key ?? 'd', entity: 'MOVEMENT', key: 'k', labelEn: 'Label', labelAr: null, type: 'TEXT', required: false,
  options: [], active: true, sortOrder: 0, ...over,
});

const DEFS = [
  def({ key: 'weight', labelEn: 'Weight', labelAr: 'الوزن', type: 'NUMBER', sortOrder: 2 }),
  def({ key: 'gate', labelEn: 'Gate', type: 'SELECT', required: true, options: ['North', 'South'], sortOrder: 1 }),
  def({ key: 'old', labelEn: 'Old one', active: false, sortOrder: 0 }),
];

let latest: Record<string, string> = {};
function Harness({ errors = [] }: { errors?: CustomFieldIssue[] }) {
  const [values, setValues] = useState<Record<string, string>>({});
  latest = values;
  return <CustomFieldInputs entity="MOVEMENT" values={values} onChange={setValues} errors={errors} />;
}

function open(errors: CustomFieldIssue[] = []) {
  stubApi({ '/auth/refresh': session, '/custom-fields?entity=MOVEMENT': reply(200, DEFS) });
  render(<AuthProvider><Harness errors={errors} /></AuthProvider>);
}

describe('CustomFieldInputs', () => {
  beforeEach(async () => {
    localStorage.clear();
    latest = {};
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('renders active definitions in sortOrder, a required select with its options and a required marker', async () => {
    open();
    const gate = await screen.findByLabelText('Gate');
    expect(gate.tagName).toBe('SELECT');
    expect(Array.from((gate as HTMLSelectElement).options).map((o) => o.text)).toEqual(['Choose…', 'North', 'South']);
    expect(screen.queryByLabelText(/Old one/)).not.toBeInTheDocument();
    const order = screen.getAllByRole('combobox', { hidden: true }).length + screen.getAllByRole('textbox').length;
    expect(order).toBe(2);
    expect(gate.compareDocumentPosition(screen.getByLabelText('Weight')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Nothing is chosen for the user: the blank stays blank, so the server answers REQUIRED.
    expect(gate).toHaveValue('');
    expect(latest.gate).toBeUndefined();
  });

  it('a stored option that was taken off the list is shown, so that what the list shows is what is sent', async () => {
    stubApi({ '/auth/refresh': session, '/custom-fields?entity=MOVEMENT': reply(200, DEFS) });
    render(<AuthProvider><CustomFieldInputs entity="MOVEMENT" values={{ gate: 'East' }} onChange={() => undefined} /></AuthProvider>);
    expect(await screen.findByLabelText('Gate')).toHaveDisplayValue('East');
  });

  it('a refused list field is marked as an error, like the others', async () => {
    open([{ key: 'gate', reason: 'REQUIRED' }]);
    const gate = await screen.findByLabelText('Gate');
    expect(gate).toHaveAttribute('aria-invalid', 'true');
    expect(gate).toHaveAccessibleDescription('This field is required.');
  });

  it('marks a required custom field in text, not with an asterisk', async () => {
    open();
    const gate = await screen.findByLabelText('Gate');
    expect(screen.queryByText(/\*/)).toBeNull();
    expect(screen.getByText('(required)')).toBeInTheDocument();
    expect(gate).toHaveAttribute('aria-required', 'true');
    // Only the required definition carries the mark; the optional one stays plain.
    expect(screen.getAllByText('(required)')).toHaveLength(1);
    expect(screen.getByLabelText('Weight')).not.toHaveAttribute('aria-required');
  });

  it('a NUMBER typed with Arabic digits and separators is held as a plain decimal string', async () => {
    open();
    const weight = await screen.findByLabelText('Weight');
    expect(weight).toHaveAttribute('inputmode', 'decimal');
    await userEvent.setup().type(weight, '١٬٢٠٠٫٥');
    expect(latest.weight).toBe('1200.5');
    expect(customFieldsBody(DEFS.filter((d) => d.active), latest, 'create')).toEqual({ weight: '1200.5' });
  });

  it('shows the server reason for a key under its field', async () => {
    open([{ key: 'gate', reason: 'OPTION' }]);
    expect(await screen.findByText('Choose one of the listed options.')).toBeInTheDocument();
    expect(screen.getByLabelText('Gate')).toHaveAccessibleDescription('Choose one of the listed options.');
  });

  it('a field whose key is "constructor" starts blank like any other', async () => {
    stubApi({ '/auth/refresh': session, '/custom-fields?entity=MOVEMENT': reply(200, [def({ key: 'constructor', labelEn: 'Constructor' })]) });
    render(<AuthProvider><Harness /></AuthProvider>);
    expect(await screen.findByLabelText('Constructor')).toHaveValue('');
  });

  it('labels follow the language, falling back to the other', async () => {
    await setLocale('ar');
    open();
    expect(await screen.findByLabelText('الوزن')).toBeInTheDocument();
    expect(screen.getByLabelText('Gate')).toBeInTheDocument();
  });
});

describe('customFieldsBody', () => {
  const defs = [def({ key: 'a' }), def({ key: 'b' })];
  it('leaves blanks out on create, and on update sends only what changed, a cleared value as null', () => {
    expect(customFieldsBody(defs, { a: ' x ', b: '' }, 'create')).toEqual({ a: 'x' });
    expect(customFieldsBody(defs, { a: 'x', b: '' }, 'update', { a: 'w', b: 'y' })).toEqual({ a: 'x', b: null });
    expect(customFieldsBody(defs, { a: 'w', b: '' }, 'update', { a: 'w' })).toBeUndefined();
    expect(customFieldsBody(defs, {}, 'create')).toBeUndefined();
  });
  it('never sends a key without an active definition', () => {
    expect(customFieldsBody(defs, { a: 'x', gone: 'y' }, 'create')).toEqual({ a: 'x' });
  });
  it('reads a field whose key is "constructor" as blank until it is filled in', () => {
    const named = [def({ key: 'constructor' }), def({ key: 'driver' })];
    expect(customFieldsBody(named, {}, 'create')).toBeUndefined();
    expect(customFieldsBody(named, { driver: 'Ali' }, 'create')).toEqual({ driver: 'Ali' });
    expect(customFieldsBody(named, { driver: 'Ali' }, 'update', { driver: 'Ali' })).toBeUndefined();
    expect(customFieldsBody(named, { constructor: 'Hassan' } as Record<string, string>, 'create')).toEqual({ constructor: 'Hassan' });
  });
});

describe('customFieldPairs', () => {
  it('shows nothing for a field whose key is "constructor" when the record holds no such value', () => {
    const named = [def({ key: 'constructor', labelEn: 'Constructor' }), def({ key: 'driver', labelEn: 'Driver' })];
    expect(customFieldPairs(named, { driver: 'Ali' }, 'en')).toEqual([{ key: 'driver', label: 'Driver', value: 'Ali' }]);
    expect(customFieldPairs(named, { constructor: 'Hassan' } as Record<string, unknown>, 'en')).toEqual([{ key: 'constructor', label: 'Constructor', value: 'Hassan' }]);
  });
});
