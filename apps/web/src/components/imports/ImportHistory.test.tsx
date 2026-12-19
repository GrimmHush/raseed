import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { ImportJobListItem } from '@raseed/shared';
import * as auth from '../../auth/AuthProvider';
import { initI18n, setLocale } from '../../i18n';
import { ImportHistory } from './ImportHistory';

const U1 = '44444444-4444-4444-8444-444444444444';
const P1 = '11111111-1111-4111-8111-111111111111';

const item = (over: Partial<ImportJobListItem>): ImportJobListItem => ({
  id: '33333333-3333-4333-8333-333333333333',
  kind: 'ITEMS',
  projectId: null,
  status: 'COMMITTED',
  fileName: 'items.xlsx',
  rowCount: 120,
  summary: { items: 120 },
  createdAt: '2026-12-02T22:30:00.000Z',
  createdById: U1,
  committedAt: null,
  committedById: null,
  reversedAt: null,
  reversedById: null,
  errorCount: 0,
  warningCount: 0,
  ...over,
});

describe('ImportHistory', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(auth, 'useCompanyTimeZone').mockReturnValue('Africa/Nairobi');
  });
  afterEach(() => vi.restoreAllMocks());

  it('lists kind, project, file, status, rows, company-zone date and who; opens a job', async () => {
    const onOpen = vi.fn();
    render(
      <ImportHistory
        items={[
          item({}),
          item({ id: '55555555-5555-4555-8555-555555555555', kind: 'MOVEMENTS', projectId: P1, status: 'INVALID', fileName: 'moves.xlsx', rowCount: 1500, createdById: 'gone', errorCount: 3 }),
        ]}
        projectNames={new Map([[P1, 'Westlands']])}
        userNames={new Map([[U1, 'Amina']])}
        onOpen={onOpen}
      />,
    );
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    const first = within(rows[0]!).getAllByRole('cell').map((c) => c.textContent);
    // 22:30 UTC is the next day in Nairobi (D-024).
    expect(first.slice(0, 7)).toEqual(['Items', '—', 'items.xlsx', 'Imported', '120', '2026-12-03', 'Amina']);
    const second = within(rows[1]!).getAllByRole('cell').map((c) => c.textContent);
    expect(second.slice(0, 7)).toEqual(['Historical movements', 'Westlands', 'moves.xlsx', 'Has errors', '1,500', '2026-12-03', '—']);
    await userEvent.click(within(rows[1]!).getByRole('button', { name: 'Open' }));
    expect(onOpen).toHaveBeenCalledWith('55555555-5555-4555-8555-555555555555');
  });

  it('says when there is nothing yet, and offers the import guide', () => {
    render(<MemoryRouter><ImportHistory items={[]} projectNames={new Map()} userNames={new Map()} onOpen={vi.fn()} /></MemoryRouter>);
    const empty = screen.getByTestId('empty-state');
    expect(empty).toHaveTextContent('No imports yet.');
    expect(empty).toHaveTextContent('Bring in your opening stock from a spreadsheet. The guide shows how.');
    expect(within(empty).getByRole('link', { name: 'Open import guide' })).toHaveAttribute('href', '/imports/guide');
  });

  it('each history row labels its kind, file, status and date for the card view, and leaves project, rows and who to wider screens', () => {
    render(<MemoryRouter><ImportHistory items={[item({})]} projectNames={new Map()} userNames={new Map([[U1, 'Amina']])} onOpen={vi.fn()} /></MemoryRouter>);
    const cells = within(screen.getAllByRole('row')[1]!).getAllByRole('cell');
    expect(cells.map((c) => c.getAttribute('data-label'))).toEqual(['Kind:', null, 'File:', 'Status:', null, 'Date:', null, null]);
    for (const i of [1, 4, 6]) expect(cells[i]!.className).toContain('hidden');
    // Every cell keeps its bare text; the Open button takes its own line.
    expect(cells[2]).toHaveTextContent(/^items\.xlsx$/);
    expect(cells[7]!.className).toContain('basis-full');
  });
});
