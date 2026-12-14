import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import arCatalog from '../locales/ar/catalog.json';
import enCatalog from '../locales/en/catalog.json';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { STALE_TEXT, staleBody } from '../test/staleText';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { ProjectMinTable } from './ProjectMinTable';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const MINS = '/items/i1/project-settings';
const session = reply(200, {
  accessToken: 't',
  user: { id: 'u', name: 'Saif', role: 'STORES_MANAGER', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en' },
});
const CATALOG = { en: enCatalog.form.projectMins, ar: arCatalog.form.projectMins } as const;
const label = (template: string, project: string) => template.replace('{{project}}', project);
const puts = (mock: ReturnType<typeof stubApi>) => callsTo(mock, MINS).filter(([, init]) => init?.method === 'PUT');

describe('ProjectMinTable stale saves (O8, D-128)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it.each(['en', 'ar'] as const)('on STALE_WRITE offers reload (%s)', async (locale) => {
    await setLocale(locale);
    const text = STALE_TEXT[locale];
    const words = CATALOG[locale];
    let reads = 0;
    const mock = stubApi({
      '/auth/refresh': session,
      [MINS]: (init) => {
        if (init.method === 'PUT') {
          const sent = JSON.parse(init.body as string) as { projectId: string; minQty: string | null; version?: number };
          return sent.version === 1
            ? reply(200, { ...sent, itemId: 'i1', version: 2 })
            : reply(409, staleBody({ projectId: P1, itemId: 'i1', minQty: '7', version: 1 }));
        }
        reads += 1;
        return reply(200, [
          reads === 1 ? { projectId: P1, projectName: 'Westlands', minQty: null, version: 0 } : { projectId: P1, projectName: 'Westlands', minQty: '7', version: 1 },
          { projectId: P2, projectName: 'Karen', minQty: '4', version: 3 },
        ]);
      },
    });
    render(<AuthProvider><ProjectMinTable itemId="i1" /></AuthProvider>);
    const u = userEvent.setup();
    const westlands = await screen.findByLabelText(label(words.qty, 'Westlands'));
    const karen = screen.getByLabelText(label(words.qty, 'Karen'));
    await u.type(westlands, '12');
    // Unsaved input in another row, which a Reload of this row must leave alone.
    await u.clear(karen);
    await u.type(karen, '9');
    await u.click(screen.getByRole('button', { name: label(words.save, 'Westlands') }));

    // The row's save carried the version it was loaded at (0: no override then); refused, Reload is offered.
    expect(await screen.findByText(text.message)).toBeInTheDocument();
    expect(bodyOf(puts(mock)[0])).toEqual({ projectId: P1, minQty: '12', version: 0 });

    await u.click(screen.getByRole('button', { name: text.reload }));
    await waitFor(() => expect(westlands).toHaveValue('7'));
    expect(screen.queryByText(text.message)).not.toBeInTheDocument();
    expect(karen).toHaveValue('9');
    expect(reads).toBe(2);

    // Saved again from the reloaded row, it sends the current version and keeps the one the server answers.
    await u.clear(westlands);
    await u.type(westlands, '12');
    await u.click(screen.getByRole('button', { name: label(words.save, 'Westlands') }));
    await waitFor(() => expect(puts(mock)).toHaveLength(2));
    expect(bodyOf(puts(mock)[1])).toEqual({ projectId: P1, minQty: '12', version: 1 });
    expect(await screen.findByText(words.saved)).toBeInTheDocument();
  });
});
