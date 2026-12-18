import { useSyncExternalStore } from 'react';
import type { Severity } from '../components/alertSeverity';

/**
 * Last known alert counts per severity tier, shared by every banner instance: each screen renders its own AppShell,
 * so the banner remounts on every navigation and must start from what the previous one knew. The nav count and the
 * dashboard's alerts tile read the same counts, so the alerts are fetched once per navigation, by the banner.
 * The counts belong to one user in one company: they are stored with that owner and read back only for the same
 * owner, and AuthProvider clears them whenever the session ends or a different user is adopted.
 */
export type AlertCounts = Readonly<Record<Severity, number>>;

let owner: string | null = null;
// Replaced, never mutated: the reference is the useSyncExternalStore snapshot.
let counts: AlertCounts | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function ownerKey(session: { user: { id: string }; company: { id: string } } | null): string | null {
  return session ? `${session.company.id}:${session.user.id}` : null;
}
/** null when nothing is known for this owner. The same object until the next write. */
export function readKnown(forOwner: string | null): AlertCounts | null {
  return forOwner !== null && forOwner === owner ? counts : null;
}
export function writeKnown(forOwner: string, next: Record<Severity, number>): void {
  owner = forOwner;
  counts = { ...next };
  emit();
}
export function clearKnown(): void {
  owner = null;
  counts = null;
  emit();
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
