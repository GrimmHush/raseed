import { comparePaddleSubscriptions, type OurPaddleSubscription } from './paddle-reconcile';
import type { PaddleSubscriptionState } from '../billing/providers/paddle.client';

const their = (over: Partial<PaddleSubscriptionState> = {}): PaddleSubscriptionState => ({ id: 'sub_1', status: 'active', nextBilledAt: null, cancelScheduled: false, items: [], credits: true, ...over });
const our = (over: Partial<OurPaddleSubscription> = {}): OurPaddleSubscription => ({ subscriptionId: 'sub_1', status: 'active', settling: false, ...over });
const compare = (o: { company?: { status: string | null; cancelScheduled: boolean }; ours?: OurPaddleSubscription[]; theirs?: PaddleSubscriptionState[]; same?: boolean }) =>
  comparePaddleSubscriptions(o.company ?? { status: 'ACTIVE', cancelScheduled: false }, o.ours ?? [our()], new Map((o.theirs ?? [their()]).map((s) => [s.id, s])), () => o.same ?? true).map((f) => f.kind);

describe('comparePaddleSubscriptions (M31, D-203)', () => {
  it.each([
    ['everything equal', {}, []],
    ['no card subscription', { ours: [], theirs: [] }, []],
    ['one that ended on both sides', { ours: [our({ status: 'canceled' })], theirs: [] }, []],
    ['one Paddle ended and we did not hear of', { theirs: [] }, ['STATUS_DIFFERS']],
    ['one overdue there only', { theirs: [their({ status: 'past_due' })] }, ['STATUS_DIFFERS']],
    ['a cancel only we have', { company: { status: 'ACTIVE', cancelScheduled: true } }, ['CANCEL_DIFFERS']],
    ['a cancel only Paddle has', { theirs: [their({ cancelScheduled: true })] }, ['CANCEL_DIFFERS']],
    ['a cancelled company still charged', { company: { status: 'CANCELLED', cancelScheduled: false } }, ['CHARGES_CANCELLED_COMPANY']],
    ['other items', { same: false }, ['ITEMS_DIFFER']],
    ['other items on one that is ending', { same: false, company: { status: 'ACTIVE', cancelScheduled: true }, theirs: [their({ cancelScheduled: true })] }, []],
    ['two that both charge', { ours: [our(), our({ subscriptionId: 'sub_2' })], theirs: [their(), their({ id: 'sub_2' })] }, ['TWO_SUBSCRIPTIONS']],
    ['a change minutes old', { ours: [our({ settling: true })], theirs: [], same: false }, []],
  ])('%s', (_label, input, kinds) => {
    expect(compare(input)).toEqual(kinds);
  });
});
