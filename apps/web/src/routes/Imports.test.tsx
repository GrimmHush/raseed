import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImportJobDto } from '@raseed/shared';
import { AppRoutes } from '../App';
import { AuthProvider } from '../auth/AuthProvider';
import { HOME_H1 } from '../test/roleHome';
import { initI18n, setLocale } from '../i18n';
import { callsTo, deferred, fileReply, reply, spyOnSave, stubApi, type Reply } from '../test/stubApi';
import { Imports } from './Imports';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const JOB = '33333333-3333-4333-8333-333333333333';
const USER = '44444444-4444-4444-8444-444444444444';

const sessionAs = (role: string) =>
  reply(200, {
    accessToken: 't',
    user: { id: USER, name: 'Saif', role, locale: 'en', homeProjectId: null },
    company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
  });

const project = (id: string, name: string, status = 'ACTIVE') => ({
  id, name, status, extraSeats: 0, storekeeperCanEnterPrices: false, requireApprovalOverPlan: false,
  createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
});

const job = (over: Partial<ImportJobDto> = {}): ImportJobDto => ({
  id: JOB, kind: 'ITEMS', projectId: null, status: 'VALIDATED', fileName: 'items.xlsx', rowCount: 2, issues: [],
  summary: null, createdAt: '2026-12-03T08:00:00.000Z', createdById: USER, committedAt: null, committedById: null, reversedAt: null, reversedById: null, negativeKey: null, ...over,
});

const xlsx = () => new File(['PK'], 'items.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

/** GET and POST /imports share one path, so the handler branches on the method. */
function imports(upload: Reply, list: unknown[] = []) {
  return (init: RequestInit) => (init.method === 'POST' ? upload : reply(200, list));
}

function open(upload: Reply = reply(201, job()), extra: Parameters<typeof stubApi>[0] = {}) {
  const mock = stubApi({
    '/auth/refresh': sessionAs('STORES_MANAGER'),
    '/projects': reply(200, { projects: [project(P1, 'Westlands'), project(P2, 'Old site', 'ARCHIVED')] }),
    '/users': reply(200, { users: [], seats: null }),
    '/custom-fields?entity=ITEM': reply(200, []),
    '/custom-fields?entity=MOVEMENT': reply(200, []),
    '/imports': imports(upload),
    ...extra,
  });
  render(
    <AuthProvider>
      <MemoryRouter><Imports /></MemoryRouter>
    </AuthProvider>,
  );
  return mock;
}

const uploads = (mock: ReturnType<typeof stubApi>) => callsTo(mock, '/imports').filter(([, init]) => (init as RequestInit)?.method === 'POST');

describe('Imports', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('has one page heading', async () => {
    open();
    await screen.findByLabelText('What to import');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('offers the five kinds, and a project picker of active projects for the project kinds', async () => {
    const user = userEvent.setup();
    open();
    const kind = await screen.findByLabelText('What to import');
    expect([...(kind as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(
      ['Items', 'Opening balances', 'Historical movements', 'Assets', 'Plan lines'],
    );
    expect(screen.queryByLabelText('Project')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Read the step-by-step import guide' })).toHaveAttribute('href', '/imports/guide');
    await user.selectOptions(kind, 'MOVEMENTS');
    const picker = await screen.findByLabelText('Project');
    await waitFor(() => expect([...(picker as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(['Choose a project', 'Westlands']));
  });

  it('downloads the template for the chosen kind', async () => {
    const user = userEvent.setup();
    const save = spyOnSave();
    const mock = open(reply(201, job()), {
      '/imports/templates/ASSETS.xlsx': fileReply('assets-template.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
    });
    await user.selectOptions(await screen.findByLabelText('What to import'), 'ASSETS');
    await user.click(screen.getByRole('button', { name: 'Download template' }));
    await waitFor(() => expect(save.saved).toEqual(['assets-template.xlsx']));
    expect(callsTo(mock, '/imports/templates/ASSETS.xlsx')).toHaveLength(1);
  });

  it('uploads kind, project and file as multipart, and shows the preview', async () => {
    const user = userEvent.setup();
    const mock = open(reply(201, job({ kind: 'MOVEMENTS', projectId: P1, issues: [{ row: 3, column: 'date', code: 'INVALID_DATE', severity: 'ERROR', value: '31/2/26' }], status: 'INVALID' })));
    await user.selectOptions(await screen.findByLabelText('What to import'), 'MOVEMENTS');
    await waitFor(() => expect(screen.getByRole('option', { name: 'Westlands' })).toBeInTheDocument());
    const button = screen.getByRole('button', { name: 'Upload' });
    expect(button).toBeDisabled();
    await user.upload(screen.getByLabelText('Excel file (.xlsx)'), xlsx());
    expect(button).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('Project'), P1);
    await user.click(button);
    expect(await screen.findByText('Not a valid date')).toBeInTheDocument();
    const [call] = uploads(mock);
    const body = (call![1] as RequestInit).body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(body.get('kind')).toBe('MOVEMENTS');
    expect(body.get('projectId')).toBe(P1);
    expect((body.get('file') as File).name).toBe('items.xlsx');
    expect(screen.getByRole('button', { name: 'Confirm import' })).toBeDisabled();
  });

  it('IMPORT_TEMPLATE_MISMATCH lists the missing and repeated columns by their labels', async () => {
    const user = userEvent.setup();
    open(reply(422, { code: 'IMPORT_TEMPLATE_MISMATCH', details: { missing: ['code', 'unit'], duplicate: ['category', 'grade'] } }));
    await user.upload(await screen.findByLabelText('Excel file (.xlsx)'), xlsx());
    await user.click(screen.getByRole('button', { name: 'Upload' }));
    expect(await screen.findByText('These required columns are missing: Item code, Unit.')).toBeInTheDocument();
    expect(screen.getByText('These columns appear more than once: Category, grade.')).toBeInTheDocument();
  });

  it('IMPORT_TEMPLATE_MISMATCH with a version names the version found and the one this app reads', async () => {
    const user = userEvent.setup();
    open(reply(422, { code: 'IMPORT_TEMPLATE_MISMATCH', details: { version: '2', expected: 1 } }));
    await user.upload(await screen.findByLabelText('Excel file (.xlsx)'), xlsx());
    await user.click(screen.getByRole('button', { name: 'Upload' }));
    expect(await screen.findByText('This file is from template version 2, but this app reads version 1. Download the template again and copy your rows into it.')).toBeInTheDocument();
  });

  it('IMPORT_TOO_LARGE names the row count and the cap', async () => {
    const user = userEvent.setup();
    open(reply(422, { code: 'IMPORT_TOO_LARGE', details: { rows: 6200, max: 5000 } }));
    await user.upload(await screen.findByLabelText('Excel file (.xlsx)'), xlsx());
    await user.click(screen.getByRole('button', { name: 'Upload' }));
    expect(await screen.findByText('This file has 6,200 rows. One upload takes at most 5,000. Split it and upload the parts.')).toBeInTheDocument();
  });

  it.each([
    [{ reason: 'COLUMNS', columns: 16384, max: 200 }, 'A sheet in this file has 16,384 columns. A sheet can have at most 200. Delete the extra columns, empty formatted ones included, and upload it again.'],
    [{ reason: 'INFLATED_SIZE', maxBytes: 52428800 }, 'This file holds more data than one upload can take once it is unpacked. Split it and upload the parts.'],
    [{ reason: 'COMPRESSION_RATIO', maxRatio: 100 }, 'This file holds more data than one upload can take once it is unpacked. Split it and upload the parts.'],
    [{ reason: 'ZIP_ENTRIES', max: 10000 }, 'This file holds more data than one upload can take once it is unpacked. Split it and upload the parts.'],
  ])('M14-j: IMPORT_TOO_LARGE %j names its reason, never the row cap', async (details, text) => {
    const user = userEvent.setup();
    open(reply(422, { code: 'IMPORT_TOO_LARGE', details }));
    await user.upload(await screen.findByLabelText('Excel file (.xlsx)'), xlsx());
    await user.click(screen.getByRole('button', { name: 'Upload' }));
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByText(/5,000 rows/)).not.toBeInTheDocument();
  });

  it.each([
    [413, 'FILE_TOO_LARGE', 'This file is larger than 5 MB. Split it and upload the parts.'],
    [422, 'IMPORT_FILE_INVALID', 'This file can\'t be read as Excel. Save it as .xlsx and upload it again.'],
  ])('a %s %s shows as a form error', async (status, code, text) => {
    const user = userEvent.setup();
    open(reply(status, { code }));
    await user.upload(await screen.findByLabelText('Excel file (.xlsx)'), xlsx());
    await user.click(screen.getByRole('button', { name: 'Upload' }));
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('shows the history of past imports', async () => {
    open(reply(201, job()), {
      '/imports': imports(reply(201, job()), [{
        id: JOB, kind: 'PLAN_LINES', projectId: P2, status: 'COMMITTED', fileName: 'plan.xlsx', rowCount: 40, summary: { planLines: 40 },
        createdAt: '2026-12-01T08:00:00.000Z', createdById: USER, committedAt: null, committedById: null, reversedAt: null, reversedById: null, errorCount: 0, warningCount: 0,
      }]),
    });
    expect(await screen.findByText('plan.xlsx')).toBeInTheDocument();
    // Archived projects still name their past imports.
    expect(screen.getByText('Old site')).toBeInTheDocument();
  });

  describe('history paging', () => {
    const listed = (id: string, fileName: string, createdAt: string) => ({
      id, kind: 'ITEMS', projectId: null, status: 'COMMITTED', fileName, rowCount: 1, summary: null,
      createdAt, createdById: USER, committedAt: null, committedById: null, reversedAt: null, reversedById: null, errorCount: 0, warningCount: 0,
    });
    const A = listed('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'newer.xlsx', '2026-12-03T08:00:00.000Z');
    const B = listed('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'older.xlsx', '2026-12-02T08:00:00.000Z');
    /** GET /imports answers each queued reply in turn (the last one repeats); POST answers `upload`. */
    const history = (upload: Reply, ...pages: unknown[]) => {
      let n = 0;
      return (init: RequestInit) => {
        if (init.method === 'POST') return upload;
        const next = pages[Math.min(n++, pages.length - 1)];
        return next instanceof Promise ? (next as Promise<Reply>) : reply(200, next);
      };
    };
    const gets = (mock: ReturnType<typeof stubApi>) => callsTo(mock, '/imports?limit=50').concat(callsTo(mock, '/imports?limit=50&cursor=CUR1'));

    it('loads the next page of history and appends it', async () => {
      const user = userEvent.setup();
      const mock = open(reply(201, job()), { '/imports': history(reply(201, job()), { imports: [A], nextCursor: 'CUR1' }, { imports: [B], nextCursor: null }) });
      expect(await screen.findByText('newer.xlsx')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Load more' }));
      expect(await screen.findByText('older.xlsx')).toBeInTheDocument();
      expect(screen.getByText('newer.xlsx')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
      expect(callsTo(mock, '/imports?limit=50')).toHaveLength(1);
      expect(callsTo(mock, '/imports?limit=50&cursor=CUR1')).toHaveLength(1);
      expect(gets(mock)).toHaveLength(2);
    });

    it("an older API's bare array is one last page", async () => {
      open(reply(201, job()), { '/imports': history(reply(201, job()), [A, B]) });
      expect(await screen.findByText('older.xlsx')).toBeInTheDocument();
      expect(screen.getByText('newer.xlsx')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    });

    const C = listed('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'committed.xlsx', '2026-12-04T08:00:00.000Z');
    /** Open, load a second page, upload, and return with Confirm import ready. */
    async function toConfirm(user: ReturnType<typeof userEvent.setup>, reloadReply: unknown) {
      const mock = open(reply(201, job()), {
        '/imports': history(reply(201, job()), { imports: [A], nextCursor: 'CUR1' }, { imports: [B], nextCursor: null }, { imports: [A], nextCursor: 'CUR1' }, reloadReply),
        [`/imports/${JOB}/commit`]: reply(200, job({ status: 'COMMITTED', summary: { items: 2 } })),
      });
      await screen.findByText('newer.xlsx');
      await user.click(screen.getByRole('button', { name: 'Load more' }));
      await screen.findByText('older.xlsx');
      await user.upload(screen.getByLabelText('Excel file (.xlsx)'), xlsx());
      await user.click(screen.getByRole('button', { name: 'Upload' }));
      return { mock, confirm: await screen.findByRole('button', { name: 'Confirm import' }) };
    }

    it('a commit reloads the first page', async () => {
      const user = userEvent.setup();
      const { confirm } = await toConfirm(user, { imports: [C], nextCursor: null });
      await user.click(confirm);
      // Only the commit's reload answers with committed.xlsx; it replaces the appended page.
      expect(await screen.findByText('committed.xlsx')).toBeInTheDocument();
      expect(screen.queryByText('older.xlsx')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    });

    it('Load more is not offered while the first page reloads, so the reload wins', async () => {
      const user = userEvent.setup();
      const pending = deferred<Reply>();
      const { confirm } = await toConfirm(user, pending.promise);
      await user.click(confirm);
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument());
      pending.resolve(reply(200, { imports: [C], nextCursor: null }));
      expect(await screen.findByText('committed.xlsx')).toBeInTheDocument();
      expect(screen.queryByText('older.xlsx')).not.toBeInTheDocument();
    });
  });
});

describe('Imports route guard', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(['STOREKEEPER', 'ACCOUNTANT', 'MANAGEMENT'])('sends %s from the import centre home (D-100)', async (role) => {
    const mock = stubApi({ '/auth/refresh': sessionAs(role) });
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/imports']}><AppRoutes /></MemoryRouter>
      </AuthProvider>,
    );
    expect(await screen.findByRole('heading', { name: HOME_H1[role]!, level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Import centre', level: 1 })).not.toBeInTheDocument();
    expect(callsTo(mock, '/imports')).toHaveLength(0);
  });

  it('lets STORES_MANAGER open the import centre', async () => {
    stubApi({
      '/auth/refresh': sessionAs('STORES_MANAGER'),
      '/projects': reply(200, { projects: [] }),
      '/users': reply(200, { users: [], seats: null }),
      '/custom-fields?entity=ITEM': reply(200, []),
      '/imports': reply(200, []),
    });
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/imports']}><AppRoutes /></MemoryRouter>
      </AuthProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'Import centre', level: 1 })).toBeInTheDocument();
  });
});
