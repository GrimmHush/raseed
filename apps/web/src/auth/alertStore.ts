import { useSyncExternalStore } from 'react';
import { showAppBadge } from '../pwa/appBadge';
import type { Severity } from '../components/alertSeverity';

/**
 * Last known alert counts per severity tier, shared by every banner instance: each screen renders its own AppShell,
 * so the banner remounts on every navigation and must start from what the previous one knew. The nav count and the
 * dashboard's alerts tile read the same counts, so the alerts are fetched once per navigation, by the banner.
 * The counts belong to one user in one company: they are stored with that owner and read back only for the same
 * owner, and AuthProvider clears them whenever the session ends or a different user is adopted.
 */
export type AlertCounts = Readonly<Record<Severity, number>> & {
  /** Answers to this user's own edit requests that they have not seen (D-219); counted in `attention` too. */
  readonly decided?: number;
  /** One id per urgent alert (D-223), to tell a new one from one already dismissed. */
  readonly urgentIds?: readonly string[];
};

let owner: string | null = null;
// Replaced, never mutated: the reference is the useSyncExternalStore snapshot.
let counts: AlertCounts | null = null;
/** M22 T15: the owner whose first alerts read has settled (answered or failed). The shell holds its content until then. */
let settledOwner: string | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function ownerKey(session: { user: { id: string }; company: { id: string } } | null): string | null {
  return session ? `${session.company.id}:${session.user.id}` : null;
}
/** null when nothing is known for this owner. The same object until the next write. */
export function readKnown(forOwner: string | null): AlertCounts | null {
  return forOwner !== null && forOwner === owner ? counts : null;
}
export function writeKnown(forOwner: string, next: AlertCounts): void {
  owner = forOwner;
  counts = { ...next };
  settledOwner = forOwner;
  emit();
}
export function clearKnown(): void {
  owner = null;
  counts = null;
  settledOwner = null;
  showAppBadge(0);
  emit();
}
/** M22 T15: a failed read settles too (the banner then shows its muted marker); an answer settles through writeKnown. */
export function markSettled(forOwner: string): void {
  if (settledOwner === forOwner) return;
  settledOwner = forOwner;
  emit();
}
/** Whether this owner's first alerts read has settled (answered or failed). */
export function isSettled(forOwner: string | null): boolean {
  return forOwner !== null && forOwner === settledOwner;
}
export function subscribeKnown(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** The counts last known for this session's user, or null; re-renders when the banner's next read lands. */
export function useKnownAlertCounts(session: { user: { id: string }; company: { id: string } } | null): AlertCounts | null {
  const forOwner = ownerKey(session);
  return useSyncExternalStore(subscribeKnown, () => readKnown(forOwner));
}
