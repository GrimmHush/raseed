import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { SubscriptionProvider } from '../auth/SubscriptionProvider';
import { AssetFormDialog } from '../components/AssetDialogs';
import { VoidDialog } from '../components/VoidDialog';
import { initI18n, setLocale } from '../i18n';
import { OfflineProvider } from '../offline/OfflineProvider';
import { I1, P1, referenceData } from '../test/offlineFixtures';
import { reply, stubApi } from '../test/stubApi';
import enBilling from '../locales/en/billing.json';
import { READ_ONLY, READ_ONLY_REASON, meReply, sessionAs } from '../test/subscriptionFixtures';
import { COUNT, countView } from '../test/stockCountFixtures';
import { Assets } from './Assets';
import { AssetDetail } from './AssetDetail';
import { Catalog } from './Catalog';
import { CompanySettings } from './CompanySettings';
import { CustomFieldsSettings } from './CustomFieldsSettings';
import { EditRequests } from './EditRequests';
import { Imports } from './Imports';
import { ItemCard } from './ItemCard';
import { ItemForm } from './ItemForm';
import { MovementEntry } from './MovementEntry';
import { MovementSeveral } from './MovementSeveral';
import { Plan } from './Plan';
import { ProjectLists } from './ProjectLists';
import { Projects } from './Projects';
import { StockCountDetail } from './StockCountDetail';
import { StockCounts } from './StockCounts';
import { TransferDetail } from './TransferDetail';
import { TransferNew } from './TransferNew';
import { Users } from './Users';

/**
 * D-054: the read-only sweep. Each listed screen is opened for a company whose /me says READ_ONLY, and its
 * primary mutating control must be disabled with the one-line reason beside it. The server still decides.
 */

const P2 = '22222222-2222-4222-8222-222222222222';
const proj = (id: string, name: string) => ({
  id, name, status: 'ACTIVE', extraSeats: 0, storekeeperCanEnterPrices: false, requireApprovalOverPlan: false,
  createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
});
const cement = {
  id: I1, code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', categoryId: 'c', unit: 'bag', minQty: null, tracksExpiry: false,
  dimensions: null, pcsPerBox: null, m2PerBox: null, imageUrl: null, notes: null, customFields: null, active: true, hasMovements: true,
  createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
};

function mount(ui: ReactElement, role: string, handlers: Parameters<typeof stubApi>[0] = {}, route = '/') {
  const mock = stubApi({
    '/auth/refresh': sessionAs(role, P1),
    '/me': meReply(READ_ONLY),
    '/sync/reference': reply(200, referenceData()),
    '/sync/commands': reply(200, { results: [] }),
    '/edit-requests/pending-count': reply(200, { count: 0 }),
    '/alerts': reply(200, { alerts: [] }),
    ...handlers,
  });
  render(
    <AuthProvider>
      <OfflineProvider>
        <SubscriptionProvider>
          <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
        </SubscriptionProvider>
      </OfflineProvider>
    </AuthProvider>,
  );
  return mock;
}

const USERS_REASON = enBilling.readOnly.users;

/** The control is disabled (a button) or marked disabled (a link) once /me has said READ_ONLY, and the reason is shown. */
async function expectLocked(query: () => HTMLElement, reason: string = READ_ONLY_REASON) {
  // Re-queried: a link is a different element once it is locked.
  await waitFor(() => {
    const element = query();
    expect((element as HTMLButtonElement).disabled || element.getAttribute('aria-disabled') === 'true').toBe(true);
  });
  // A screen may lock a change and a download, each with its own reason.
  expect(screen.getAllByTestId('read-only-reason').map((el) => el.textContent)).toContain(reason);
}

describe('read-only sweep (D-054)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('MovementEntry: Record movement', async () => {
    mount(<MovementEntry />, 'STOREKEEPER', {
      '/projects': reply(200, { projects: [proj(P1, 'Westlands')] }),
      '/company': reply(200, { hiddenIssueFields: [] }),
      '/custom-fields?entity=MOVEMENT': reply(200, []),
      [`/projects/${P1}/lists`]: reply(200, { BLOCK: [], FLOOR: [], ELEMENT: [] }),
    });
    await expectLocked(() => screen.getByRole('button', { name: 'Record movement' }));
  });

  it('MovementSeveral: Record all', async () => {
    mount(<MovementSeveral />, 'STOREKEEPER', {
      '/projects': reply(200, { projects: [proj(P1, 'Westlands')] }),
      '/company': reply(200, { hiddenIssueFields: [] }),
      '/custom-fields?entity=MOVEMENT': reply(200, []),
    });
    await expectLocked(() => screen.getByRole('button', { name: 'Record all' }));
  });

  it('Catalog: Add item and Edit are disabled links, with the reason', async () => {
    mount(<Catalog />, 'STORES_MANAGER', {
      '/catalog/items': reply(200, { items: [cement], nextCursor: null }),
      '/catalog/categories': reply(200, []),
    });
    await expectLocked(() => screen.getByRole('link', { name: 'Add item' }));
    await expectLocked(() => screen.getByRole('link', { name: 'Edit CEM-01' }));
    // Reading is not touched: the card link still goes to the card.
    expect(screen.getByRole('link', { name: 'Item card for CEM-01' })).toHaveAttribute('href', `/items/${I1}/card`);
  });

  it('StockCounts: Start a count', async () => {
    mount(<StockCounts />, 'STORES_MANAGER', { '/stock-counts': reply(200, { items: [], nextCursor: null }) });
    await expectLocked(() => screen.getByRole('button', { name: 'Start a count' }));
  });

  it('StockCountDetail: no box to type in, and Cancel count', async () => {
    mount(
      <Routes><Route path="/stock-counts/:id" element={<StockCountDetail />} /></Routes>, 'STORES_MANAGER',
      { [`/stock-counts/${COUNT}`]: reply(200, countView()) }, `/stock-counts/${COUNT}`,
    );
    await expectLocked(() => screen.getByRole('button', { name: 'Cancel count' }), enBilling.readOnly.download);
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  });

  it('CategoryPanel (in Catalog): Add category', async () => {
    mount(<Catalog />, 'STORES_MANAGER', {
      '/catalog/items': reply(200, { items: [], nextCursor: null }),
      '/catalog/categories': reply(200, []),
    });
    await expectLocked(() => screen.getByRole('button', { name: 'Add category' }));
  });

  it('ItemForm: Save', async () => {
    mount(
      <Routes><Route path="/items/new" element={<ItemForm />} /></Routes>, 'STORES_MANAGER',
      { '/catalog/categories': reply(200, []), '/custom-fields?entity=ITEM': reply(200, []) }, '/items/new',
    );
    await expectLocked(() => screen.getByRole('button', { name: 'Save' }));
  });

  it('Users, AddUserForm and UserRow: Add user and Edit; Deactivate stays, it only frees a seat (D-233)', async () => {
    const person = (id: string, name: string) => ({
      id, name, email: `${id}@example.co.ke`, phone: null, role: 'STOREKEEPER', homeProjectId: P1, locale: 'en', active: true,
      lastLoginAt: null, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
    });
    mount(<Users />, 'MANAGEMENT', {
      '/projects': reply(200, { projects: [proj(P1, 'Westlands Tower')], usage: { used: 1, max: 3 } }),
      [`/users?projectId=${P1}`]: reply(200, { users: [person('u2', 'Amina Wanjiru')], seats: { used: 1, total: 3 } }),
    });
    await expectLocked(() => screen.getByRole('button', { name: 'Add user' }), USERS_REASON);
    await expectLocked(() => screen.getByRole('button', { name: 'Edit Amina Wanjiru' }), USERS_REASON);
    expect(screen.getByRole('button', { name: 'Deactivate Amina Wanjiru' })).toBeEnabled();
  });

  it('Projects: Add project and the project toggles', async () => {
    mount(<Projects />, 'MANAGEMENT', {
      '/projects': reply(200, { projects: [proj(P1, 'Westlands Tower')], usage: { used: 1, max: 3 } }),
    });
    await expectLocked(() => screen.getByRole('button', { name: 'Add project' }));
    await expectLocked(() => screen.getByRole('checkbox', { name: 'Issues beyond plan need approval' }));
  });

  it('Projects: Restore (D-238)', async () => {
    mount(<Projects />, 'MANAGEMENT', {
      '/projects': reply(200, { projects: [{ ...proj(P1, 'Old Site'), status: 'ARCHIVED' }], usage: { used: 0, max: 3 } }),
    });
    await expectLocked(() => screen.getByRole('button', { name: 'Restore Old Site' }));
  });

  it('ProjectLists: Add and Remove', async () => {
    mount(
      <Routes><Route path="/settings/projects/:projectId/lists" element={<ProjectLists />} /></Routes>, 'STORES_MANAGER',
      {
        '/projects': reply(200, { projects: [proj(P1, 'Westlands Tower')] }),
        [`/projects/${P1}/lists`]: reply(200, { BLOCK: [{ id: 'b1', value: 'Block A' }], FLOOR: [], ELEMENT: [] }),
      },
      `/settings/projects/${P1}/lists`,
    );
    await expectLocked(() => screen.getByRole('button', { name: 'Remove Block A' }));
    expect(screen.getAllByRole('button', { name: 'Add' }).every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
  });

  it('Plan: Add line, Edit and Delete', async () => {
    mount(<Plan />, 'STORES_MANAGER', {
      '/projects': reply(200, { projects: [proj(P1, 'Westlands')] }),
      [`/projects/${P1}/lists`]: reply(200, { BLOCK: [], FLOOR: [], ELEMENT: [] }),
      [`/plans/vs-actual?projectId=${P1}`]: reply(200, {
        rows: [{
          planLineId: 'L1', item: { id: I1, code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', unit: 'bag' }, block: null, element: null,
          planned: '100', issued: '40', returned: '5', actual: '35', remaining: '65', pctUsed: '35.0', overrun: false,
        }],
      }),
    }, '/plan');
    await expectLocked(() => screen.getByRole('button', { name: 'Add line' }));
    await expectLocked(() => screen.getByRole('button', { name: 'Edit' }));
    await expectLocked(() => screen.getByRole('button', { name: 'Delete' }));
  });

  it('Assets: New asset', async () => {
    mount(<Assets />, 'STORES_MANAGER', { '/assets': reply(200, { assets: [], nextCursor: null }) });
    // The empty list offers New asset too (M12 Task 10): the header's and the empty state's are both locked.
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'New asset' })).toHaveLength(2));
    await expectLocked(() => screen.getAllByRole('button', { name: 'New asset' })[0]!);
    await expectLocked(() => screen.getAllByRole('button', { name: 'New asset' })[1]!);
  });

  it('AssetDialogs: the dialog submit', async () => {
    mount(<AssetFormDialog onClose={() => undefined} onDone={() => undefined} />, 'STORES_MANAGER');
    await expectLocked(() => screen.getByRole('button', { name: 'Save' }));
  });

  it('AssetDetail: Edit, Deactivate and Assign', async () => {
    const A1 = '55555555-5555-4555-8555-555555555555';
    mount(
      <Routes><Route path="/assets/:id" element={<AssetDetail />} /></Routes>, 'STORES_MANAGER',
      {
        '/projects': reply(200, { projects: [proj(P1, 'Westlands')] }),
        [`/assets/${A1}`]: reply(200, {
          id: A1, name: 'Concrete mixer', category: 'Machinery', unitPrice: '1500.5', totalQty: 10, outstandingQty: 0, lostQty: 0,
          availableQty: 10, value: '15005.00', active: true, notes: null, serialNumbers: [],
          byCondition: { GOOD: 10, NEEDS_MAINTENANCE: 0, DAMAGED: 0, LOST: 0 }, assignments: [],
        }),
      },
      `/assets/${A1}`,
    );
    await expectLocked(() => screen.getByRole('button', { name: 'Assign' }));
    await expectLocked(() => screen.getByRole('button', { name: 'Edit' }));
  });

  it('TransferNew: Dispatch', async () => {
    mount(<TransferNew />, 'STORES_MANAGER', {
      '/projects': reply(200, { projects: [proj(P1, 'Westlands'), proj(P2, 'Karen')] }),
      [`/transfers/destinations?fromProjectId=${P1}`]: reply(200, [{ id: P2, name: 'Karen' }]),
      '/me': meReply(READ_ONLY),
    });
    await expectLocked(() => screen.getByRole('button', { name: 'Dispatch' }));
  });

  it('TransferDetail: Confirm receipt and Cancel transfer', async () => {
    const view = {
      id: 't1', status: 'DISPATCHED', from: { id: P1, name: 'Westlands' }, to: { id: P2, name: 'Karen' },
      occurredAt: '2026-11-10T09:00:00.000Z', docNo: 'DN-7', note: null, dispatchedBy: { id: 'u', name: 'Saif' },
      receivedAt: null, receivedBy: null, cancelledAt: null, cancelledBy: null, cancelReason: null,
      createdAt: '2026-11-10T09:00:00.000Z', hasDiscrepancy: false, discrepancyValue: '0', canReceive: true, canCancel: true,
      lines: [{
        id: '55555555-5555-4555-8555-555555555555', item: { id: I1, code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', unit: 'bag' },
        sentQty: '10', receivedQty: null, shortQty: null, shortValue: null,
      }],
    };
    mount(
      <Routes><Route path="/transfers/:id" element={<TransferDetail />} /></Routes>, 'STORES_MANAGER',
      { '/transfers/t1': reply(200, view) }, '/transfers/t1',
    );
    await expectLocked(() => screen.getByRole('button', { name: 'Confirm receipt' }));
    await expectLocked(() => screen.getByRole('button', { name: 'Cancel transfer' }));
    await expectLocked(() => screen.getByRole('button', { name: 'Print note' }), 'Your subscription is read-only, so downloads are turned off.');
  });

  it('TransferDetail: Receive the rest (D-239)', async () => {
    const view = {
      id: 't1', status: 'PARTIALLY_RECEIVED', from: { id: P1, name: 'Westlands' }, to: { id: P2, name: 'Karen' },
      occurredAt: '2026-11-10T09:00:00.000Z', docNo: null, note: null, dispatchedBy: { id: 'u', name: 'Saif' },
      receivedAt: '2026-11-11T09:00:00.000Z', receivedBy: { id: 'u', name: 'Saif' }, cancelledAt: null, cancelledBy: null, cancelReason: null,
      createdAt: '2026-11-10T09:00:00.000Z', hasDiscrepancy: true, discrepancyValue: '80', canReceive: false, canCancel: false, canReceiveRest: true,
      lines: [{
        id: '55555555-5555-4555-8555-555555555555', item: { id: I1, code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', unit: 'bag' },
        sentQty: '10', receivedQty: '6', shortQty: '4', shortValue: '80',
      }],
    };
    mount(
      <Routes><Route path="/transfers/:id" element={<TransferDetail />} /></Routes>, 'STORES_MANAGER',
      { '/transfers/t1': reply(200, view) }, '/transfers/t1',
    );
    await expectLocked(() => screen.getByRole('button', { name: 'Receive the rest' }));
  });

  it('Imports: Upload', async () => {
    mount(<Imports />, 'STORES_MANAGER', {
      '/projects': reply(200, { projects: [proj(P1, 'Westlands')] }),
      '/users': reply(200, { users: [], seats: null }),
      '/custom-fields?entity=ITEM': reply(200, []),
      '/custom-fields?entity=MOVEMENT': reply(200, []),
      '/imports': reply(200, []),
    });
    const file = new File(['PK'], 'items.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    await userEvent.setup().upload(await screen.findByLabelText('Excel file (.xlsx)'), file);
    await expectLocked(() => screen.getByRole('button', { name: 'Upload' }));
  });

  it('CompanySettings: Save', async () => {
    mount(<CompanySettings />, 'MANAGEMENT', {
      '/company': reply(200, { name: 'Co', timezone: 'Africa/Nairobi', backdateLimitDays: 7, expiryAlertDays: 30, transferOverdueDays: 7, hiddenIssueFields: [] }),
    });
    await expectLocked(() => screen.getByRole('button', { name: 'Save' }));
  });

  it('CustomFieldsSettings: Add field and Edit', async () => {
    const gate = {
      id: 'f1', entity: 'MOVEMENT', key: 'gate', labelEn: 'Gate', labelAr: null, type: 'TEXT', required: false, options: [], active: true, sortOrder: 0,
    };
    mount(<CustomFieldsSettings />, 'MANAGEMENT', {
      '/custom-fields?entity=ITEM': reply(200, []),
      '/custom-fields?entity=MOVEMENT': reply(200, [gate]),
    });
    await expectLocked(() => screen.getByRole('button', { name: 'Add field to Movement fields (receipts and issues)' }));
    await expectLocked(() => screen.getByRole('button', { name: 'Edit Gate' }));
  });

  it('EditRequests: Approve and Reject', async () => {
    const movement = {
      id: 'm1', type: 'RECEIPT', direction: 'IN', projectId: 'p1', itemId: 'i1', qty: '100', unitPrice: '700',
      occurredAt: '2026-11-03T12:00:00.000Z', createdAt: '2026-11-03T12:00:00.000Z', voided: false, docNo: null,
      item: { id: 'i1', code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت' },
    };
    mount(<EditRequests />, 'STORES_MANAGER', {
      '/edit-requests?status=PENDING': reply(200, {
        items: [{
          id: 'r1', kind: 'CORRECT', status: 'PENDING', reason: 'Typo', createdAt: '2026-11-04T09:00:00.000Z',
          proposed: { qty: '90', unitPrice: '700.0000', occurredAt: '2026-11-03T12:00:00.000Z' },
          requestedBy: { id: 'k', name: 'Karim' }, project: { id: 'p1', name: 'Site A' }, movement,
        }],
        nextCursor: null,
      }),
    });
    await expectLocked(() => screen.getByRole('button', { name: 'Approve' }));
    await expectLocked(() => screen.getByRole('button', { name: 'Reject' }));
  });

  it('VoidDialog: Void movement', async () => {
    mount(<VoidDialog movementId="m1" onClose={() => undefined} onVoided={() => undefined} />, 'STORES_MANAGER');
    await expectLocked(() => screen.getByRole('button', { name: 'Void movement' }));
  });

  it('ItemCard: the PDF export button, with the download reason', async () => {
    mount(
      <Routes><Route path="/items/:id/card" element={<ItemCard />} /></Routes>, 'STORES_MANAGER',
      {
        [`/catalog/items/${I1}`]: reply(200, cement),
        '/projects': reply(200, { projects: [proj(P1, 'Westlands')] }),
        [`/items/${I1}/card?projectId=${P1}`]: reply(200, {
          rows: [], balance: { qty: '0', avgCost: '0', value: '0', provisional: false }, openingBalance: { qty: '0', avgCost: '0', value: '0' },
          pricePendingCount: 0, nextCursor: null,
        }),
      },
      `/items/${I1}/card`,
    );
    await expectLocked(() => screen.getByRole('button', { name: 'PDF' }), 'Your subscription is read-only, so downloads are turned off.');
  });

  it('offline: a snapshot that says not writable disables MovementEntry with the same reason', async () => {
    const { seedReference, seedSnapshot, unreachable } = await import('../test/offlineFixtures');
    await seedSnapshot('STOREKEEPER');
    await seedReference(referenceData({ writable: false }));
    mount(<MovementEntry />, 'STOREKEEPER', { '/auth/refresh': unreachable, '/sync/commands': unreachable });
    await expectLocked(() => screen.getByRole('button', { name: 'Record movement' }));
  });
});
