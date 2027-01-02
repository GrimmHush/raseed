import { useState } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../../auth/AuthProvider';
import { initI18n, setLocale } from '../../i18n';
import { callsTo, deferred, reply, stubApi, type Reply } from '../../test/stubApi';
import { SupplierFields } from './SupplierFields';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const path = (project: string) => `/movements/suppliers?projectId=${project}`;

function Form({ projectId }: { projectId: string }) {
  const [supplier, setSupplier] = useState('');
  return <SupplierFields projectId={projectId} supplier={supplier} docNo="" onSupplier={setSupplier} onDocNo={() => undefined} />;
}

function show(handlers: Parameters<typeof stubApi>[0]) {
  const mock = stubApi({
    '/auth/refresh': reply(200, {
      accessToken: 't',
      user: { id: 'u', name: 'Saif', role: 'STORES_MANAGER', locale: 'en', homeProjectId: P1 },
      company: { id: 'c', name: 'Co', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
    }),
    ...handlers,
  });
  const view = render(<AuthProvider><Form projectId={P1} /></AuthProvider>);
  return { mock, to: (projectId: string) => view.rerender(<AuthProvider><Form projectId={projectId} /></AuthProvider>) };
}

const suggested = () => Array.from(document.querySelectorAll('datalist option')).map((o) => (o as HTMLOptionElement).value);

describe('SupplierFields suggestions (D-242)', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('suggests the names used in the project, and takes any other', async () => {
    show({ [path(P1)]: reply(200, { suppliers: ['Bamburi Cement', 'شركة الأمل'] }) });
    await waitFor(() => expect(suggested()).toEqual(['Bamburi Cement', 'شركة الأمل']));
    const field = screen.getByLabelText('Supplier');
    expect(field).toHaveAttribute('list', document.querySelector('datalist')!.id);
    await userEvent.setup().type(field, 'Somebody new');
    expect(field).toHaveValue('Somebody new');
  });

  it('can be typed in while the names load, and keeps what was typed', async () => {
    const late = deferred<Reply>();
    show({ [path(P1)]: () => late.promise });
    const field = screen.getByLabelText('Supplier');
    await userEvent.setup().type(field, 'Bam');
    await act(async () => late.resolve(reply(200, { suppliers: ['Bamburi'] })));
    await waitFor(() => expect(suggested()).toEqual(['Bamburi']));
    expect(field).toHaveValue('Bam');
  });

  it('a failure shows nothing: a plain field, no message', async () => {
    const { mock } = show({ [path(P1)]: reply(500, { code: 'INTERNAL' }) });
    await waitFor(() => expect(callsTo(mock, path(P1))).toHaveLength(1));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Supplier' })).not.toHaveAttribute('list');
  });

  it('asks nothing while the device is offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { mock } = show({ '/auth/refresh': () => { throw new TypeError('Failed to fetch'); } });
    await waitFor(() => expect(callsTo(mock, '/auth/refresh').length).toBeGreaterThan(0));
    expect(screen.getByRole('textbox', { name: 'Supplier' })).toBeInTheDocument();
    expect(suggested()).toEqual([]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it("another project's late answer is not shown for this one", async () => {
    const late = deferred<Reply>();
    const { to } = show({ [path(P1)]: () => late.promise, [path(P2)]: reply(200, { suppliers: ['Twiga'] }) });
    await waitFor(() => expect(screen.getByLabelText('Supplier')).toBeInTheDocument());
    to(P2);
    await waitFor(() => expect(suggested()).toEqual(['Twiga']));
    await act(async () => late.resolve(reply(200, { suppliers: ['Bamburi'] })));
    expect(suggested()).toEqual(['Twiga']);
  });
});
