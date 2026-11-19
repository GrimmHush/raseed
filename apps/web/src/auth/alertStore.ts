/**
 * Last known alert total, shared by every banner instance: each screen renders its own AppHeader,
 * so the banner remounts on every navigation and must start from what the previous one knew.
 * The total belongs to one user in one company: it is stored with that owner and read back only for
 * the same owner, and AuthProvider clears it whenever the session ends or a different user is adopted.
 */
let owner: string | null = null;
let total: number | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function ownerKey(session: { user: { id: string }; company: { id: string } } | null): string | null {
  return session ? `${session.company.id}:${session.user.id}` : null;
}
/** null when nothing is known for this owner. */
export function readKnown(forOwner: string | null): number | null {
  return forOwner !== null && forOwner === owner ? total : null;
}
export function writeKnown(forOwner: string, next: number): void {
  owner = forOwner;
  total = next;
  emit();
}
export function clearKnown(): void {
  owner = null;
  total = null;
  emit();
}
export function subscribeKnown(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
