import { createContext, useContext } from 'react';
import type { MeSubscription, TrialVerification } from '@raseed/shared';

export interface SubscriptionValue {
  /** `company.subscription` from GET /me; null until it is read (or in offline mode). */
  subscription: MeSubscription | null;
  /** The company's IANA zone from /me, null until read. The banner's "today" is counted in it (D-024). */
  timeZone: string | null;
  /** GET /me `trialVerification` (controller Ruling R3): the verification banner's only key. Null until read, offline, or nothing to show. */
  trialVerification?: TrialVerification;
  /**
   * M14 (D-110): GET /me `mfaEnrolled`, the user's own two-step sign-in. Null until read, offline, or from a server
   * that does not send it: the MANAGEMENT nudge shows only on a definite false.
   */
  mfaEnrolled?: boolean | null;
  /** M26: GET /me `maintenance`, the planned-maintenance window (ISO instants as sent). Null until read, offline, or none planned. */
  maintenance?: { startsAt: string; endsAt: string } | null;
  /** False only in READ_ONLY and CANCELLED. True while unknown: the server decides (D-049). */
  writable: boolean;
  /**
   * M22 T15: the first GET /me for the current user has settled (answered or failed). True offline, with no user,
   * and without a provider (a screen under test), so nothing waits on it there. Absent counts as settled.
   */
  meSettled?: boolean;
  /** Reads /me again (the provider does it on mount and on any SUBSCRIPTION_READ_ONLY answer). */
  refetch: () => Promise<void>;
}

/** Without a provider (a screen under test) nothing is known, so nothing is disabled. */
export const SubscriptionContext = createContext<SubscriptionValue>({
  subscription: null,
  timeZone: null,
  trialVerification: null,
  mfaEnrolled: null,
  writable: true,
  meSettled: true,
  refetch: async () => undefined,
});

export function useSubscription(): SubscriptionValue {
  return useContext(SubscriptionContext);
}

/**
 * D-054: may this company write? Controls disable on false and say why; the server still decides, so an
 * unknown state (loading, no /me yet, a snapshot cached before M6) is writable.
 */
export function useCanWrite(): boolean {
  return useContext(SubscriptionContext).writable;
}
