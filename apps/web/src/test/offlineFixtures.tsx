import { addDays, dayInZone } from '@raseed/shared';
import { resolveDeviceId } from '../auth/deviceId';
import { db } from '../offline/db';
import type { CachedReference } from '../offline/reference';
import { saveSnapshot } from '../offline/session';
import { reply } from './stubApi';
import { COMPANY_ZONE } from './timeZone';

export const P1 = '11111111-1111-4111-8111-111111111111';
export const P2 = '22222222-2222-4222-8222-222222222222';
export const I1 = '33333333-3333-4333-8333-333333333333';
export const I2 = '44444444-4444-4444-8444-444444444444';
export const L1 = '55555555-5555-4555-8555-555555555555';
export const T1 = '66666666-6666-4666-8666-666666666666';
export const ISSUE_1 = '77777777-7777-4777-8777-777777777777';

export const user = (role: string) => ({ id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: P1 });
export const company = { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: COMPANY_ZONE };
export const sessionReply = (role: string) => reply(200, { accessToken: 't', user: user(role), company });

export const incoming = {
  id: T1, status: 'DISPATCHED', from: { id: P2, name: 'Karen' }, to: { id: P1, name: 'Westlands' },
  occurredAt: '2026-11-10T09:00:00.000Z', docNo: 'DN-7', note: null, dispatchedBy: { id: 'u2', name: 'Ali' },
  receivedAt: null, receivedBy: null, cancelledAt: null, cancelledBy: null, cancelReason: null,
  createdAt: '2026-11-10T09:00:00.000Z', hasDiscrepancy: false, discrepancyValue: '0', canReceive: true, canCancel: true,
  lines: [{
    id: L1, item: { id: I1, code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', unit: 'bag' },
    sentQty: '10', receivedQty: null, unitCost: '20', shortQty: null, shortValue: null,
  }],
};

export function referenceData(over: Partial<CachedReference['data']> = {}): CachedReference['data'] {
  return {
    asOf: new Date().toISOString(),
    company: { name: 'Nairobi Contractors Ltd', timezone: COMPANY_ZONE, backdateLimitDays: 7, hiddenIssueFields: [] },
    projects: [{ id: P1, name: 'Westlands', status: 'ACTIVE', storekeeperCanEnterPrices: false, requireApprovalOverPlan: false }],
    projectLists: { [P1]: { BLOCK: [{ id: 'b1', value: 'Block A' }, { id: 'b2', value: 'Block B' }], FLOOR: [], ELEMENT: [] } },
    items: [
      { id: I1, code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', unit: 'bag', tracksExpiry: false, customFields: null },
      { id: I2, code: 'STL-02', nameEn: 'Steel bar', nameAr: 'حديد تسليح', unit: 'pc', tracksExpiry: false, customFields: null },
    ],
    customFields: [{
      id: '88888888-8888-4888-8888-888888888888', entity: 'MOVEMENT', key: 'gate', labelEn: 'Gate', labelAr: 'البوابة',
      type: 'TEXT', required: false, options: [], active: true, sortOrder: 0,
    }],
    balances: [{ projectId: P1, itemId: I1, qty: '5' }],
    returnableIssues: [{
      projectId: P1, itemId: I1, id: ISSUE_1, occurredAt: '2026-11-05T09:00:00.000Z', qty: '10', returnedQty: '2.5', returnableQty: '7.5', block: 'A', element: 'Slab',
    }],
    incomingTransfers: [incoming],
    ...over,
  } as CachedReference['data'];
}

/** Puts a cache for user `u`; `fetchedAt` now (fresh) unless given. */
export async function seedReference(data = referenceData(), fetchedAt: number | null = Date.now()): Promise<void> {
  await db.reference.put({ key: 'snapshot', value: { userId: 'u', asOf: data.asOf, fetchedAt, data } satisfies CachedReference });
}

/** A snapshot for this device, so a boot whose refresh fails with NETWORK opens offline mode (D-046). */
export async function seedSnapshot(role: string): Promise<void> {
  await saveSnapshot({ accessToken: 't', user: user(role), company } as never, resolveDeviceId());
}

/** A refresh that cannot reach the server. */
export const unreachable = () => Promise.reject(new TypeError('Failed to fetch'));

/**
 * Final review I3: a proxy (Caddy, Railway) answering 502/503/504 for an API that is not there, before the offline
 * indicator has flipped. With no `body` the answer is an HTML error page (not JSON); with one, it is the proxy's own
 * JSON, whose `code` is not the API's.
 */
export const gatewayDown = (status: 502 | 503 | 504, body?: unknown) => () => ({
  ok: false,
  status,
  json: async () => {
    if (body === undefined) throw new SyntaxError('Unexpected token < in JSON');
    return body;
  },
  headers: new Headers(),
});

/** The three gateway answers each write path must queue on: an HTML page, and JSON with a code that is not the API's. */
export const GATEWAY_CASES = [
  ['502 with an HTML page', gatewayDown(502)],
  ['503 with JSON carrying the proxy’s own code', gatewayDown(503, { code: 'APPLICATION_NOT_FOUND', message: 'Application not found' })],
  ['504 with JSON carrying no code', gatewayDown(504, { status: 'error' })],
] as const;

export const localDate = (offsetDays = 0) => addDays(dayInZone(new Date(), COMPANY_ZONE), offsetDays);
