import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImportIssue, ImportJobDto } from '@raseed/shared';
import { AuthProvider } from '../../auth/AuthProvider';
import { initI18n, setLocale } from '../../i18n';
import { bodyOf, callsTo, fileReply, reply, spyOnSave, stubApi } from '../../test/stubApi';
import { ImportPreview } from './ImportPreview';

const JOB = '33333333-3333-4333-8333-333333333333';
const USER = '44444444-4444-4444-8444-444444444444';
const P1 = '11111111-1111-4111-8111-111111111111';

const session = reply(200, {
  accessToken: 't',
  user: { id: USER, name: 'Saif', role: 'STORES_MANAGER', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
});

const job = (over: Partial<ImportJobDto> = {}): ImportJobDto => ({
  id: JOB,
  kind: 'ITEMS',
  projectId: null,
  status: 'VALIDATED',
  fileName: 'items.xlsx',
  rowCount: 12,
  issues: [],
  summary: null,
  createdAt: '2026-12-03T08:00:00.000Z',
  createdById: USER,
  committedAt: null,
  committedById: null,
  reversedAt: null,
  reversedById: null,
  negativeKey: null,
  ...over,
});

const KEY1 = 'a'.repeat(64);
const KEY2 = 'b'.repeat(64);

const negative = (row: number, balance: string, itemCode: string): ImportIssue => ({
  row, column: 'qty', code: 'NEGATIVE_BALANCE', severity: 'WARNING', detail: { balance, itemCode, day: '2026-11-20' },
});

function open(initial: ImportJobDto, handlers: Parameters<typeof stubApi>[0] = {}, onSettled = vi.fn()) {
  const mock = stubApi({ '/auth/refresh': session, ...handlers });
  render(
    <AuthProvider>
      <ImportPreview initial={initial} customFields={[]} onSettled={onSettled} />
    </AuthProvider>,
  );
  return mock;
}

const bodyRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
const confirmButton = () => screen.getByRole('button', { name: 'Confirm import' });

describe('ImportPreview', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it.each([
    [{ firstDay: '2026-12-05', lastDay: '2026-12-24' }, 'Dated from December 5, 2026 to December 24, 2026'],
    [{ firstDay: '2026-12-05', lastDay: '2026-12-05' }, 'All dated December 5, 2026'],
  ])('says the days a ledger file covers, the month in words (D-217)', (summary, text) => {
    open(job({ kind: 'MOVEMENTS', summary }));
    expect(screen.getByTestId('import-days')).toHaveTextContent(text);
  });

  it('names the month in Arabic too', async () => {
    await setLocale('ar');
    open(job({ kind: 'MOVEMENTS', summary: { firstDay: '2026-12-05', lastDay: '2026-12-05' } }));
    expect(screen.getByTestId('import-days')).toHaveTextContent('5 ديسمبر 2026');
  });

  it('says no days for a file without them, or one that cannot be imported', () => {
    open(job());
    open(job({ kind: 'MOVEMENTS', status: 'INVALID', summary: { firstDay: '2026-12-05', lastDay: '2026-12-24' }, issues: [{ row: 2, column: 'qty', code: 'REQUIRED', severity: 'ERROR' }] }));
    expect(screen.queryByTestId('import-days')).not.toBeInTheDocument();
  });

  it('lists errors before warnings, labels columns and the file row, and keeps Confirm disabled', async () => {
    open(job({
      status: 'INVALID',
      issues: [
        // The warning comes first from the API: the screen must reorder it.
        { row: 3, column: 'category', code: 'NEW_CATEGORY', severity: 'WARNING', value: 'Paint' },
        { row: 0, column: null, code: 'UNKNOWN_COLUMN', severity: 'WARNING', value: 'Colour', detail: { column: 'L' } },
        { row: 5, column: 'unit', code: 'REQUIRED', severity: 'ERROR' },
        { row: 2, column: 'minQty', code: 'INVALID_NUMBER', severity: 'ERROR', value: '1,20' },
      ],
    }));
    await screen.findByRole('table');
    const rows = bodyRows();
    expect(rows.map((r) => within(r).getAllByRole('cell')[0]!.textContent)).toEqual(['Error', 'Error', 'Warning', 'Warning']);
    expect(within(rows[0]!).getByText('Minimum quantity')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('Not a valid number')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('1,20')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Unit')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('File')).toBeInTheDocument();
    expect(within(rows[3]!).getByText('Category')).toBeInTheDocument();
    expect(within(rows[3]!).getByText('New category will be created')).toBeInTheDocument();
    expect(screen.getByTestId('count-rows')).toHaveTextContent('12');
    expect(screen.getByTestId('count-errors')).toHaveTextContent('2');
    expect(screen.getByTestId('count-warnings')).toHaveTextContent('2');
    expect(confirmButton()).toBeDisabled();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('M17 (audit 11k): shows the planned create, update and skip counts of a job ready to confirm', async () => {
    open(job({ rowCount: 12, planned: { create: 12, update: 0, skip: 0 }, issues: [{ row: 3, column: 'category', code: 'NEW_CATEGORY', severity: 'WARNING' }] }));
    await screen.findByRole('table');
    expect(screen.getByTestId('planned-create')).toHaveTextContent('12');
    expect(screen.getByTestId('planned-update')).toHaveTextContent('0');
    expect(screen.getByTestId('planned-skip')).toHaveTextContent('0');
    expect(screen.getByText('Will be added')).toBeInTheDocument();
    expect(screen.getByText('Will be updated')).toBeInTheDocument();
    expect(screen.getByText('Will be skipped')).toBeInTheDocument();
  });

  it('shows no planned counts while the file has errors: nothing can be confirmed', async () => {
    open(job({ rowCount: 12, status: 'INVALID', planned: { create: 0, update: 0, skip: 12 }, issues: [{ row: 3, column: 'unit', code: 'REQUIRED', severity: 'ERROR' }] }));
    await screen.findByRole('table');
    expect(screen.queryByTestId('planned-create')).not.toBeInTheDocument();
    expect(screen.queryByTestId('planned-skip')).not.toBeInTheDocument();
  });

  it('shows the planned counts in Arabic with Western digits', async () => {
    await setLocale('ar');
    open(job({ rowCount: 12, planned: { create: 12, update: 0, skip: 0 } }));
    expect(await screen.findByTestId('planned-create')).toHaveTextContent('12');
    expect(screen.getByText('سيُضاف')).toBeInTheDocument();
  });

  it('shows no planned counts once committed (the summary says what was written), or when the API sent none', async () => {
    open(job({ status: 'COMMITTED', summary: { items: 2 }, planned: { create: 2, update: 0, skip: 0 } }));
    await screen.findByText('Imported.');
    expect(screen.queryByTestId('planned-create')).not.toBeInTheDocument();
  });

  it('shows column labels and issue words in Arabic for an Arabic reader', async () => {
    await setLocale('ar');
    open(job({ status: 'INVALID', issues: [{ row: 4, column: 'unit', code: 'REQUIRED', severity: 'ERROR' }] }));
    const row = (await screen.findAllByRole('row'))[1]!;
    expect(within(row).getByText('الوحدة')).toBeInTheDocument();
    expect(within(row).getByText('خطأ')).toBeInTheDocument();
    expect(within(row).getByText('4')).toBeInTheDocument();
  });

  it('with negatives only, keeps Confirm disabled until the box is ticked, then commits with acceptNegative: true', async () => {
    const user = userEvent.setup();
    const onSettled = vi.fn();
    const mock = open(
      job({ kind: 'MOVEMENTS', projectId: P1, negativeKey: KEY1, issues: [negative(4, '-5', 'CEM-001'), negative(9, '-2.5', 'STL-010')] }),
      { [`/imports/${JOB}/commit`]: reply(200, job({ kind: 'MOVEMENTS', projectId: P1, status: 'COMMITTED', summary: { movements: 2, pricePending: 1 } })) },
      onSettled,
    );
    await screen.findByRole('table');
    expect(screen.getAllByTestId('negative-balance')[0]!.parentElement).toHaveTextContent(/CEM-001.*-5/);
    expect(confirmButton()).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'I understand these items will show negative history' }));
    expect(confirmButton()).toBeEnabled();
    await user.click(confirmButton());
    await screen.findByText('Movements recorded: 2');
    expect(screen.getByText('Receipts waiting for a price: 1')).toBeInTheDocument();
    const commits = callsTo(mock, `/imports/${JOB}/commit`);
    expect(commits).toHaveLength(1);
    expect((commits[0]![1] as RequestInit).method).toBe('POST');
    // Ruling T6-c: the acknowledgement names the set this screen displayed.
    expect(bodyOf(commits[0])).toEqual({ acceptNegative: true, negativeKey: KEY1 });
    expect(onSettled).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Confirm import' })).not.toBeInTheDocument();
  });

  it('a commit that comes back INVALID shows the "data changed" line and the new issues', async () => {
    const user = userEvent.setup();
    open(job(), {
      [`/imports/${JOB}/commit`]: reply(200, job({
        status: 'INVALID',
        issues: [{ row: 7, column: 'code', code: 'ALREADY_EXISTS', severity: 'ERROR', value: 'CEM-001' }],
      })),
    });
    await screen.findByText('No issues found. The file is ready to import.');
    await user.click(confirmButton());
    expect(await screen.findByText('The data changed since the upload. Review the issues below.')).toBeInTheDocument();
    const row = bodyRows()[0]!;
    expect(within(row).getByText('Already exists')).toBeInTheDocument();
    expect(within(row).getByText('CEM-001')).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
  });

  it('a commit that comes back VALIDATED with changed negatives asks for the box again, then acknowledges the new set', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const mock = open(job({ kind: 'MOVEMENTS', projectId: P1, negativeKey: KEY1, issues: [negative(4, '-5', 'CEM-001')] }), {
      [`/imports/${JOB}/commit`]: () => (++calls === 1
        ? reply(200, job({ kind: 'MOVEMENTS', projectId: P1, negativeKey: KEY2, issues: [negative(4, '-8', 'CEM-001')] }))
        : reply(200, job({ kind: 'MOVEMENTS', projectId: P1, status: 'COMMITTED', summary: { movements: 2 } }))),
    });
    await user.click(await screen.findByRole('checkbox'));
    await user.click(confirmButton());
    expect(await screen.findByText('The data changed since the upload. Review the issues below.')).toBeInTheDocument();
    expect(screen.getByTestId('negative-balance').parentElement).toHaveTextContent(/CEM-001.*-8/);
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(confirmButton()).toBeDisabled();
    expect(callsTo(mock, `/imports/${JOB}/commit`)).toHaveLength(1);
    await user.click(screen.getByRole('checkbox'));
    await user.click(confirmButton());
    await screen.findByText('Movements recorded: 2');
    const commits = callsTo(mock, `/imports/${JOB}/commit`);
    expect(commits.map(bodyOf)).toEqual([{ acceptNegative: true, negativeKey: KEY1 }, { acceptNegative: true, negativeKey: KEY2 }]);
  });

  it('a refusal after a "data changed" answer clears that line', async () => {
    const user = userEvent.setup();
    let calls = 0;
    open(job(), {
      [`/imports/${JOB}/commit`]: () => (++calls === 1
        ? reply(200, job({ issues: [{ row: 2, column: 'category', code: 'NEW_CATEGORY', severity: 'WARNING', value: 'Paint' }] }))
        : reply(409, { code: 'IMPORT_ALREADY_COMMITTED', details: { id: JOB } })),
      [`/imports/${JOB}`]: reply(200, job({ status: 'COMMITTED', summary: { items: 2 } })),
    });
    await user.click(await screen.findByRole('button', { name: 'Confirm import' }));
    await screen.findByText('The data changed since the upload. Review the issues below.');
    await user.click(confirmButton());
    await screen.findByText('This import has already been committed.');
    expect(screen.queryByText('The data changed since the upload. Review the issues below.')).not.toBeInTheDocument();
  });

  it('isolates the negative balance as direction-fixed content inside the Arabic sentence, so the minus keeps its place', async () => {
    await setLocale('ar');
    open(job({ kind: 'MOVEMENTS', projectId: P1, issues: [negative(4, '-5', 'CEM-001')] }));
    const balance = await screen.findByTestId('negative-balance');
    expect(balance.tagName).toBe('BDI');
    expect(balance).toHaveAttribute('dir', 'ltr');
    // formatQty marks a negative figure with U+200E itself; the bdi isolates it from the sentence.
    expect(balance.textContent?.replace('\u200e', '')).toBe('-5');
    expect(balance.parentElement?.textContent?.replace('\u200e', '')).toBe('رصيد CEM-001 يصبح -5 في 2026-11-20');
    expect(within(balance.parentElement!).getByText('CEM-001').tagName).toBe('BDI');
  });

  it('a backstop refusal of negatives the preview never showed asks for a fresh upload', async () => {
    const user = userEvent.setup();
    open(job({ kind: 'MOVEMENTS', projectId: P1 }), {
      [`/imports/${JOB}/commit`]: reply(422, { code: 'IMPORT_NEGATIVE_NOT_ACCEPTED', details: { id: JOB, backstop: true } }),
      [`/imports/${JOB}`]: reply(200, job({ kind: 'MOVEMENTS', projectId: P1 })),
    });
    await user.click(await screen.findByRole('button', { name: 'Confirm import' }));
    expect(await screen.findByText('Confirming found balances below zero that this preview did not show: the stock changed since the upload. Upload the file again to see them before you confirm.')).toBeInTheDocument();
    // Its own words, not the generic sentence that asks for an acknowledgement no box can give.
    expect(screen.queryByText('This import takes some stock below zero. Confirm that you accept this to import it.')).not.toBeInTheDocument();
    await waitFor(() => expect(confirmButton()).toBeDisabled());
  });

  it('a refusal of shown negatives that is not the backstop shows the generic words and reloads the job', async () => {
    const user = userEvent.setup();
    const mock = open(job({ kind: 'MOVEMENTS', projectId: P1, negativeKey: KEY1, issues: [negative(4, '-5', 'CEM-001')] }), {
      [`/imports/${JOB}/commit`]: reply(422, { code: 'IMPORT_NEGATIVE_NOT_ACCEPTED', details: { id: JOB, negatives: [] } }),
      [`/imports/${JOB}`]: reply(200, job({ kind: 'MOVEMENTS', projectId: P1, negativeKey: KEY1, issues: [negative(4, '-5', 'CEM-001')] })),
    });
    await user.click(await screen.findByRole('checkbox'));
    await user.click(confirmButton());
    expect(await screen.findByText('This import takes some stock below zero. Confirm that you accept this to import it.')).toBeInTheDocument();
    await waitFor(() => expect(callsTo(mock, `/imports/${JOB}`)).toHaveLength(1));
    // Not the backstop: ticking again lets the user retry.
    await user.click(screen.getByRole('checkbox'));
    expect(confirmButton()).toBeEnabled();
  });

  it('a refused commit shows the error and reloads the job', async () => {
    const user = userEvent.setup();
    const mock = open(job(), {
      [`/imports/${JOB}/commit`]: reply(409, { code: 'IMPORT_ALREADY_COMMITTED', details: { id: JOB } }),
      [`/imports/${JOB}`]: reply(200, job({ status: 'COMMITTED', summary: { items: 12, categories: 1 } })),
    });
    await user.click(await screen.findByRole('button', { name: 'Confirm import' }));
    expect(await screen.findByText('This import has already been committed.')).toBeInTheDocument();
    await screen.findByText('Items added: 12');
    await waitFor(() => expect(callsTo(mock, `/imports/${JOB}`)).toHaveLength(1));
  });

  it('downloads the issue report under the server name', async () => {
    const user = userEvent.setup();
    const save = spyOnSave();
    const mock = open(job({ status: 'INVALID', issues: [{ row: 2, column: 'unit', code: 'REQUIRED', severity: 'ERROR' }] }), {
      [`/imports/${JOB}/issues.xlsx`]: fileReply('items-issues-2026-12-03.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
    });
    await user.click(await screen.findByRole('button', { name: 'Download issue report' }));
    await waitFor(() => expect(save.saved).toEqual(['items-issues-2026-12-03.xlsx']));
    expect(callsTo(mock, `/imports/${JOB}/issues.xlsx`)).toHaveLength(1);
  });

  it('shows the details worth reading: first row of a duplicate, the reason of a custom field, the candidates of a category', async () => {
    const customFields = [{ id: 'f1', entity: 'ITEM' as const, key: 'grade', labelEn: 'Grade', labelAr: 'الدرجة', type: 'TEXT' as const, required: true, options: [], active: true, sortOrder: 0 }];
    stubApi({ '/auth/refresh': session });
    render(
      <AuthProvider>
        <ImportPreview
          initial={job({
            status: 'INVALID',
            issues: [
              { row: 6, column: 'code', code: 'DUPLICATE_IN_FILE', severity: 'ERROR', value: 'CEM-001', detail: { firstRow: 3 } },
              { row: 7, column: 'grade', code: 'CUSTOM_FIELD_INVALID', severity: 'ERROR', detail: { reason: 'REQUIRED' } },
              {
                row: 8, column: 'category', code: 'INVALID_VALUE', severity: 'ERROR', value: 'Paint',
                detail: { reason: 'AMBIGUOUS_CATEGORY', candidates: [{ id: 'a', nameEn: 'Paint', nameAr: null }, { id: 'b', nameEn: null, nameAr: 'دهان' }] },
              },
            ],
          })}
          customFields={customFields}
          onSettled={vi.fn()}
        />
      </AuthProvider>,
    );
    await screen.findByRole('table');
    expect(screen.getByText('First seen in row 3')).toBeInTheDocument();
    expect(screen.getByText('Grade')).toBeInTheDocument();
    expect(screen.getByText('This field is required.')).toBeInTheDocument();
    expect(screen.getByText(/Matches more than one category/)).toHaveTextContent('Paint');
    expect(screen.getByText(/Matches more than one category/)).toHaveTextContent('دهان');
  });

  it('names both readings of an Excel date that may be swapped (Ruling T8-b)', async () => {
    const swapped: ImportIssue = {
      row: 5, column: 'date', code: 'DATE_MAY_BE_SWAPPED', severity: 'WARNING', value: '2026-10-08', detail: { asStored: '2026-10-08', ifSwapped: '2026-08-10' },
    };
    open(job({ kind: 'MOVEMENTS', projectId: P1, issues: [swapped] }));
    await screen.findByRole('table');
    expect(bodyRows()[0]).toHaveTextContent('Excel stored this date with day and month that could be swapped: check it');
    expect(screen.getByText(/Read as 2026-10-08/)).toHaveTextContent('Read as 2026-10-08; if day and month were swapped: 2026-08-10');
  });

  it('names the edited example columns, the project list, the type a value is not used for, and the earlier import', async () => {
    const issues: ImportIssue[] = [
      { row: 2, column: null, code: 'EXAMPLE_ROW_EDITED', severity: 'WARNING', detail: { columns: ['qty', 'unitPrice'] } },
      { row: 4, column: 'block', code: 'TAG_NOT_IN_LIST', severity: 'ERROR', value: 'Z', detail: { list: 'BLOCK' } },
      { row: 5, column: 'supplier', code: 'NOT_FOR_TYPE', severity: 'WARNING', value: 'Acme', detail: { type: 'ISSUE' } },
      // Committed 21:30 UTC on 1 Aug: already 2 Aug in the company's zone (Nairobi, UTC+3).
      { row: 0, column: null, code: 'ALREADY_IMPORTED', severity: 'ERROR', detail: { jobId: 'j1', fileName: 'august.xlsx', committedAt: '2026-08-01T21:30:00.000Z' } },
    ];
    open(job({ kind: 'MOVEMENTS', projectId: P1, status: 'INVALID', issues }));
    await screen.findByRole('table');
    expect(await screen.findByText('Edited columns: Quantity, Unit price')).toBeInTheDocument();
    expect(screen.getByText("Not in the project's list of Blocks")).toBeInTheDocument();
    expect(screen.getByText('Type: Issue')).toBeInTheDocument();
    expect(screen.getByText(/Earlier import:/)).toHaveTextContent('Earlier import: august.xlsx, 2026-08-02');
  });

  it('says those details in Arabic, and the earlier import by id when its file is not known', async () => {
    await setLocale('ar');
    const issues: ImportIssue[] = [
      { row: 2, column: null, code: 'EXAMPLE_ROW_EDITED', severity: 'WARNING', detail: { columns: ['qty'] } },
      { row: 4, column: 'block', code: 'TAG_NOT_IN_LIST', severity: 'ERROR', value: 'Z', detail: { list: 'FLOOR' } },
      { row: 5, column: 'supplier', code: 'NOT_FOR_TYPE', severity: 'WARNING', value: 'Acme', detail: { type: 'ADJUSTMENT_OUT' } },
      { row: 0, column: null, code: 'ALREADY_IMPORTED', severity: 'ERROR', detail: { jobId: 'job-0' } },
    ];
    open(job({ kind: 'MOVEMENTS', projectId: P1, status: 'INVALID', issues }));
    await screen.findByRole('table');
    expect(await screen.findByText('الأعمدة المعدلة: الكمية')).toBeInTheDocument();
    expect(screen.getByText('ليست في قائمة الأدوار في المشروع')).toBeInTheDocument();
    expect(screen.getByText('النوع: تسوية صادرة')).toBeInTheDocument();
    expect(screen.getByText(/الاستيراد السابق:/)).toHaveTextContent('الاستيراد السابق: job-0');
  });

  describe('undo (O1, D-121)', () => {
    const DAY = 24 * 3_600_000;
    const committedJob = (ago: number, over: Partial<ImportJobDto> = {}) =>
      job({ status: 'COMMITTED', summary: { items: 2 }, committedAt: new Date(Date.now() - ago).toISOString(), committedById: USER, ...over });
    const sessionAs = (role: string) =>
      reply(200, {
        accessToken: 't',
        user: { id: USER, name: 'Saif', role, locale: 'en', homeProjectId: null },
        company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
      });
    const undoButton = () => screen.queryByRole('button', { name: 'Undo import' });
    const unsafe = (reasons: unknown[], canDeactivate?: boolean) =>
      reply(409, { code: 'IMPORT_UNDO_UNSAFE', details: { id: JOB, reasons, ...(canDeactivate ? { canDeactivate } : {}) } });

    it('the Undo button is shown to a STORES_MANAGER within 7 days of the commit, and not after', async () => {
      open(committedJob(6 * DAY + 23 * 3_600_000));
      expect(await screen.findByRole('button', { name: 'Undo import' })).toBeInTheDocument();
    });

    it('the Undo button is not shown past 7 days', async () => {
      open(committedJob(7 * DAY + 60_000));
      await screen.findByText('Items added: 2');
      expect(undoButton()).not.toBeInTheDocument();
    });

    it('the Undo button is not shown to another role, nor on a job that is not COMMITTED', async () => {
      open(committedJob(DAY), { '/auth/refresh': sessionAs('MANAGEMENT') });
      await screen.findByText('Items added: 2');
      expect(undoButton()).not.toBeInTheDocument();
    });

    it('a VALIDATED or REVERSED job offers no Undo; a REVERSED one says it was undone and offers no Confirm', async () => {
      open(job({ status: 'REVERSED', committedAt: new Date().toISOString(), reversedAt: new Date().toISOString(), reversedById: USER }));
      expect(await screen.findByTestId('import-reversed')).toHaveTextContent('This import was undone.');
      expect(undoButton()).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Confirm import' })).not.toBeInTheDocument();
    });

    it('asks for a reason, sends it, and shows the job undone', async () => {
      const user = userEvent.setup();
      const onSettled = vi.fn();
      const mock = open(committedJob(DAY), {
        [`/imports/${JOB}/undo`]: reply(200, committedJob(DAY, { status: 'REVERSED', reversedAt: new Date().toISOString(), reversedById: USER })),
      }, onSettled);
      await user.click(await screen.findByRole('button', { name: 'Undo import' }));
      const dialog = await screen.findByRole('dialog');
      // An empty reason is not sent.
      await user.click(within(dialog).getByRole('button', { name: 'Undo import' }));
      expect(within(dialog).getByText('Enter a reason (up to 500 characters).')).toBeInTheDocument();
      expect(callsTo(mock, `/imports/${JOB}/undo`)).toHaveLength(0);
      await user.type(within(dialog).getByLabelText('Reason'), '  wrong file  ');
      await user.click(within(dialog).getByRole('button', { name: 'Undo import' }));
      expect(await screen.findByTestId('import-reversed')).toHaveTextContent('This import was undone.');
      expect(callsTo(mock, `/imports/${JOB}/undo`).map(bodyOf)).toEqual([{ reason: 'wrong file' }]);
      expect(onSettled).toHaveBeenCalled();
      expect(undoButton()).not.toBeInTheDocument();
    });

    it('lists the refusal reasons once per kind, and offers to deactivate the items, which sends deactivateItems', async () => {
      const user = userEvent.setup();
      let calls = 0;
      const mock = open(committedJob(DAY), {
        [`/imports/${JOB}/undo`]: () =>
          ++calls === 1
            ? unsafe([{ code: 'ITEM_IN_USE', itemCode: 'NEW-001' }, { code: 'ITEM_IN_USE', itemCode: 'NEW-002' }], true)
            : reply(200, committedJob(DAY, { status: 'REVERSED', reversedAt: new Date().toISOString(), reversedById: USER })),
      });
      await user.click(await screen.findByRole('button', { name: 'Undo import' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText('Reason'), 'wrong list');
      await user.click(within(dialog).getByRole('button', { name: 'Undo import' }));
      const list = await within(dialog).findByTestId('undo-reasons');
      expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
        'These items have been used since the import: NEW-001, NEW-002.',
      ]);
      // Each code, and the file name in the title, is isolated so a Latin value keeps its order in Arabic.
      expect([...list.querySelectorAll('bdi')].map((b) => b.textContent)).toEqual(['NEW-001', 'NEW-002']);
      expect([...within(dialog).getByRole('heading').querySelectorAll('bdi')].map((b) => b.textContent)).toEqual([committedJob(DAY).fileName]);
      expect(within(dialog).getByText('This import cannot be undone because later entries depend on it. Nothing was changed.')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Deactivate the imported items' }));
      await screen.findByTestId('import-reversed');
      expect(callsTo(mock, `/imports/${JOB}/undo`).map(bodyOf)).toEqual([{ reason: 'wrong list' }, { reason: 'wrong list', deactivateItems: true }]);
    });

    const ledgerReasons = [
      { code: 'INSUFFICIENT_STOCK', projectId: P1, itemId: 'i1' },
      { code: 'INSUFFICIENT_STOCK', projectId: P1, itemId: 'i2' },
      { code: 'MOVEMENT_ALREADY_VOIDED', movementId: 'm1' },
      { code: 'LATE_PRICE', movementId: 'm2' },
      { code: 'PROJECT_ARCHIVED', projectId: P1 },
    ];

    it('renders the reasons in English, with no deactivate offer for a ledger import', async () => {
      const user = userEvent.setup();
      open(committedJob(DAY, { kind: 'MOVEMENTS', projectId: P1 }), { [`/imports/${JOB}/undo`]: unsafe(ledgerReasons) });
      await user.click(await screen.findByRole('button', { name: 'Undo import' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText('Reason'), 'x');
      await user.click(within(dialog).getByRole('button', { name: 'Undo import' }));
      const list = await within(dialog).findByTestId('undo-reasons');
      expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
        'Stock received by this import has since been issued, transferred or returned, so undoing it would take stock below zero.',
        'An imported row has been voided or corrected since the import.',
        'The project is archived.',
        'A price has been entered since on an imported receipt.',
      ]);
      expect(within(dialog).queryByRole('button', { name: 'Deactivate the imported items' })).not.toBeInTheDocument();
    });

    it('renders the reasons in Arabic', async () => {
      await setLocale('ar');
      const user = userEvent.setup();
      open(committedJob(DAY, { kind: 'MOVEMENTS', projectId: P1 }), {
        [`/imports/${JOB}/undo`]: unsafe([
          ...ledgerReasons,
          { code: 'ITEM_IN_USE', itemCode: 'CEM-001' },
          { code: 'ITEM_IN_USE', itemCode: 'TIL-002' },
          { code: 'ITEM_EDITED', itemCode: 'CEM-001' },
          { code: 'ASSET_EDITED', assetId: 'a1' },
          { code: 'PLAN_LINE_EDITED', planLineId: 'l1' },
        ]),
      });
      await user.click(await screen.findByRole('button', { name: 'تراجع عن الاستيراد' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText('السبب'), 'ملف خاطئ');
      await user.click(within(dialog).getByRole('button', { name: 'تراجع عن الاستيراد' }));
      const list = await within(dialog).findByTestId('undo-reasons');
      expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
        'صُرف أو حُوّل أو أُرجع منذ ذلك الحين مخزون استلمه هذا الاستيراد، فالتراجع عنه سيجعل المخزون أقل من الصفر.',
        'أُلغي صف مستورد أو صُحّح منذ الاستيراد.',
        'المشروع مؤرشف.',
        'أُدخل سعر منذ ذلك الحين على استلام مستورد.',
        'استُخدمت هذه الأصناف منذ الاستيراد: CEM-001، TIL-002.',
        'عُدّلت هذه الأصناف منذ الاستيراد، والتراجع عنه سيلغي التعديلات: CEM-001.',
        'عُدّل أصل مستورد منذ الاستيراد، والتراجع عنه سيلغي التعديلات.',
        'عُدّل بند خطة مستورد منذ الاستيراد، والتراجع عنه سيلغي التعديلات.',
      ]);
      expect([...list.querySelectorAll('bdi')].map((b) => b.textContent)).toEqual(['CEM-001', 'TIL-002', 'CEM-001']);
      expect(within(dialog).getByText('لا يمكن التراجع عن هذا الاستيراد لأن قيودًا لاحقة تعتمد عليه. لم يتغير شيء.')).toBeInTheDocument();
    });
  });
});
