import type { Request } from 'express';
import { DomainException } from '../common/errors/domain.exception';
import { TenantSessionCheck, type SubscriptionGate, type SubscriptionReader } from '../tenancy/tenant-session-check';
import type { PaySession } from './payments.service';

/** What a `@ManualTenantTransaction` billing route hands its service so it can open its own transactions. */
export function paySession(req: Request, access: SubscriptionGate['access'], subscriptions: SubscriptionReader): PaySession {
  const { auth } = req;
  if (!auth) throw DomainException.unauthenticated();
  return { partial: TenantSessionCheck.contextFor(req, auth), auth, gate: { access, subscriptions } };
}
