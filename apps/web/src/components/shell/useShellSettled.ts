import { createContext, createElement, useContext, useEffect, useReducer, useSyncExternalStore, type ReactNode } from 'react';
import { isSettled, ownerKey, subscribeKnown } from '../../auth/alertStore';
import { useAuth } from '../../auth/AuthProvider';
import { useSubscription } from '../../auth/useSubscription';
import { useLegalStatus } from './LegalStatus';

/**
 * M22 T15 (D-191): the longest the shell holds its content on the first signed-in load. Controller ruling: 800 ms, not
 * 1500, because LCP is already 3.6–3.8 s and a longer hold costs more than the shift it saves. M25 measures both.
 */
export const SHELL_SETTLE_CAP_MS = 800;

// Module scope: the shell remounts on every route, and the hold is for the first load of a page view only.
/** The owner (`company:user`) whose first load has been shown. Once set, that owner's shells never hold again. */
let settledFor: string | null = null;
/** When the first shell for this owner started holding: a remount mid-hold keeps counting from here. */
let heldSince: { owner: string; at: number } | null = null;

/** A fresh page view: the provider calls it at sign-out, so the next sign-in is a first load again. */
export function resetShellSettled(): void {
  settledFor = null;
  heldSince = null;
}

interface ShellSettle {
  owner: string | null;
  /** Offline, or the first /me, alerts and (for a manager) terms-status reads have all settled. */
  ready: boolean;
}

const ShellSettleContext = createContext<ShellSettle | null>(null);

/**
 * Mounted once in TenantApp, inside SubscriptionProvider, LegalStatusProvider and HomeProjectProvider: the reads that
 * raise the shell's late banners live there and survive navigations. It says when they have all settled (answered or
 * failed), so the shell can show its banners and the route's content in the same frame on the first load.
 */
export function ShellSettleProvider({ children }: { children: ReactNode }) {
  const { session, offline } = useAuth();
  const owner = ownerKey(session);
  const { meSettled } = useSubscription();
  const { settled: legalSettled } = useLegalStatus();
  const alertsSettled = useSyncExternalStore(subscribeKnown, () => isSettled(owner));
  const ready = owner === null || offline || (meSettled !== false && legalSettled && alertsSettled);

  // A sign-out ends the page view's session: the next sign-in is a first load again.
  useEffect(() => {
    if (owner === null) resetShellSettled();
  }, [owner]);

  return createElement(ShellSettleContext.Provider, { value: { owner, ready } }, children);
}

function capElapsed(owner: string): boolean {
  return heldSince?.owner === owner && Date.now() - heldSince.at >= SHELL_SETTLE_CAP_MS;
}

/**
 * Whether the shell shows its content area (the banners and the route's `<main>`). False only on the first signed-in
 * load, under ShellSettleProvider, online, until the first reads settle or SHELL_SETTLE_CAP_MS has passed since the
 * first shell for this owner mounted. Once true for an owner it stays true, so later navigations never hold, and
 * neither does going offline and back. Without the provider (a screen under test) it is always true.
 */
export function useShellSettled(): boolean {
  const ctx = useContext(ShellSettleContext);
  const owner = ctx?.owner ?? null;
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const settled = ctx === null || owner === null || ctx.ready || settledFor === owner || capElapsed(owner);

  useEffect(() => {
    if (owner === null) return undefined;
    if (settled) {
      settledFor = owner;
      return undefined;
    }
    if (heldSince?.owner !== owner) heldSince = { owner, at: Date.now() };
    const left = Math.max(0, heldSince.at + SHELL_SETTLE_CAP_MS - Date.now());
    const timer = setTimeout(() => {
      settledFor = owner;
      bump();
    }, left);
    return () => clearTimeout(timer);
  }, [settled, owner]);

  return settled;
}
