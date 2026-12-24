/**
 * The "Report a problem" block (M18 Task 10, audit-21 items 16 and 30, D-167): what support needs to find a user's
 * trouble in the server logs, and nothing that identifies a person or opens an account.
 *
 * Each field is picked by name from its source; nothing is spread or serialised whole, so a field added to the session
 * later (a name, an email, a token) can never reach the block. It holds ids, a role, a locale, counts and codes:
 * no access token, no cookie, no name, no email, no phone, no request body.
 *
 * The labels stay in English in both languages: the block is read by support, and fixed labels keep it searchable.
 */

/** Only the fields the block reads. A full `Session` is accepted, and its other fields are ignored. */
export interface DiagnosticSession {
  user: { id: string; role: string };
  company: { id: string };
}

export interface DiagnosticState {
  /** The build's release (VITE_RELEASE, the deployed commit); empty in a local build. */
  release: string | undefined;
  now: Date;
  /** Null when signed out. */
  session: DiagnosticSession | null;
  /** The language the app is shown in. */
  locale: string;
  online: boolean;
  /** The signed-in user's queued entries; null where the offline store is not running (signed out). */
  pending: number | null;
  /** The code of the last sync failure, if the last sync left entries queued. */
  lastSyncError: string | null;
  /** Newest first (`recentRequestIds`). */
  requestIds: readonly string[];
}

/** An error code's shape (ERROR_CODES, NETWORK). Anything else is shown as `other`: the block carries codes, never text. */
const CODE = /^[A-Z0-9_]{1,64}$/;

export function buildDiagnostic(state: DiagnosticState): string {
  const { session } = state;
  const syncError = state.lastSyncError === null ? 'none' : CODE.test(state.lastSyncError) ? state.lastSyncError : 'other';
  return [
    'Raseed Stock problem report',
    `app: ${state.release || 'unknown'}`,
    `time: ${state.now.toISOString()}`,
    `user: ${session ? session.user.id : 'signed out'}`,
    `company: ${session ? session.company.id : '-'}`,
    `role: ${session ? session.user.role : '-'}`,
    `locale: ${state.locale}`,
    `online: ${state.online ? 'yes' : 'no'}`,
    `pending: ${state.pending ?? '-'}`,
    `last sync error: ${syncError}`,
    `request ids: ${state.requestIds.length ? state.requestIds.join(' ') : 'none'}`,
  ].join('\n');
}
