import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Item } from '../api/queries';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { ItemPicker } from './ItemPicker';

const item = (id: string, code: string, over: Partial<Item> = {}): Item => ({
  id, code, nameEn: null, nameAr: null, categoryId: 'c', unit: 'bag', minQty: null, tracksExpiry: false,
  dimensions: null, pcsPerBox: null, m2PerBox: null, imageUrl: null, notes: null, customFields: null,
  active: true, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', ...over,
});
const page = (items: Item[], nextCursor: string | null = null) => reply(200, { items, nextCursor });

const session = reply(200, {
  accessToken: 't',
  user: { id: 'u', name: 'Saif', role: 'STOREKEEPER', locale: 'en', homeProjectId: 'p1' },
  company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en' },
});

function Harness() {
  const [picked, setPicked] = useState<Item | null>(null);
  return <ItemPicker selected={picked} onSelect={setPicked} onClear={() => setPicked(null)} />;
}

function open(handlers: Parameters<typeof stubApi>[0]) {
  const mock = stubApi({ '/auth/refresh': session, ...handlers });
  render(<AuthProvider><Harness /></AuthProvider>);
  return mock;
}

describe('ItemPicker', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('searches code, English name and Arabic name through one query, with a code that holds an underscore sent literally', async () => {
    const mock = open({
      '/catalog/items?q=SND_01': page([item('i1', 'SND_01', { nameAr: 'رمل' })]),
    });
    const u = userEvent.setup();
    await u.type(await screen.findByRole('searchbox', { name: 'Find an item' }), 'SND_01');
    const list = await screen.findByRole('list', { name: 'Matching items' });
    expect(within(list).getByText('SND_01')).toBeInTheDocument();
    // One request carrying the raw text: the server escapes % and _, so the client must not.
    expect(callsTo(mock, '/catalog/items?q=SND_01')).toHaveLength(1);
  });

  it('asks for nothing until something is typed, so 647 codes are not listed unprompted', async () => {
    const mock = open({ '/catalog/items': page([item('i0', 'ALL-01')]) });
    await screen.findByRole('searchbox', { name: 'Find an item' });
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(callsTo(mock, '/catalog/items')).toHaveLength(0);
  });

  it('shows the answer to the latest search when an earlier one answers last', async () => {
    let releaseSlow: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => { releaseSlow = resolve; });
    const answers: Record<string, () => Promise<unknown>> = {
      '/auth/refresh': async () => session,
      '/catalog/items?q=a': async () => { await slow; return page([item('i1', 'STALE-A')]); },
      '/catalog/items?q=ab': async () => page([item('i2', 'FRESH-AB')]),
    };
    const seen: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const path = Object.keys(answers).find((p) => String(url).endsWith(p));
      if (!path) throw new Error(`unexpected request to ${String(url)}`);
      seen.push(path);
      return answers[path]!();
    }));
    render(<AuthProvider><Harness /></AuthProvider>);

    const u = userEvent.setup();
    const box = await screen.findByRole('searchbox', { name: 'Find an item' });
    await u.type(box, 'a');
    await vi.waitFor(() => expect(seen).toContain('/catalog/items?q=a'));
    await u.type(box, 'b');
    expect(await screen.findByText('FRESH-AB')).toBeInTheDocument();
    releaseSlow();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText('STALE-A')).not.toBeInTheDocument();
    expect(screen.getByText('FRESH-AB')).toBeInTheDocument();
  });

  it('gives each result a touch target of at least 44px and shows the picked item with a way to change it', async () => {
    open({ '/catalog/items?q=ce': page([item('i1', 'CEM-01', { nameEn: 'Cement' })]) });
    const u = userEvent.setup();
    await u.type(await screen.findByRole('searchbox', { name: 'Find an item' }), 'ce');
    const result = await screen.findByRole('button', { name: /CEM-01/ });
    expect(result.className).toContain('min-h-11');
    await u.click(result);
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.getByText('Cement')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Change item' }));
    expect(screen.getByRole('searchbox', { name: 'Find an item' })).toBeInTheDocument();
  });

  it('tells the user when there are more matches than are shown', async () => {
    open({ '/catalog/items?q=ce': page([item('i1', 'CEM-01')], 'next') });
    const u = userEvent.setup();
    await u.type(await screen.findByRole('searchbox', { name: 'Find an item' }), 'ce');
    expect(await screen.findByText('Showing the first matches. Type more to narrow them down.')).toBeInTheDocument();
  });
});
