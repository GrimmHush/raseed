import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Role, type LegalStatus } from '@raseed/shared';
import { legalStatusQuery } from '../../api/legal';
import { useAuth } from '../../auth/AuthProvider';

interface LegalStatusValue {
  status: LegalStatus | null;
  /** Reads `GET /legal/status` again (after a 409 TERMS_NOT_PUBLISHED). */
  reload: () => Promise<void>;
  /** Takes the fresh status the accept call answered. */
  setStatus: (status: LegalStatus | null) => void;
}

const LegalStatusContext = createContext<LegalStatusValue>({ status: null, reload: async () => undefined, setStatus: () => undefined });

/**
 * M17 (O2): the company's terms status, read once per signed-in manager here in TenantApp, not in AppShell: the shell
 * remounts on every route, and a read made afresh on each mount would pop the banner in on every navigation (the
 * HomeProjectProvider pattern). Held with the user it was read for, so another session never sees it. Only MANAGEMENT
 * reads it, and not offline; a failed read is "nothing to show".
 */
export function LegalStatusProvider({ children }: { children: ReactNode }) {
  const { session, offline, authedFetch } = useAuth();
  const userId = session?.user.id ?? null;
  const isManager = session?.user.role === Role.MANAGEMENT;
  const [held, setHeld] = useState<{ userId: string; status: LegalStatus | null } | null>(null);

  // T7a: a read that resolves after the session became another user, another role, or went offline must not be stored
  // (it would clobber that session's own). A generation counts every change of user, role or online state, so a read
  // that lands after a round trip (offline and back) is still stale; it is compared when the read starts and lands.
  const sessionKey = `${userId ?? ''}|${isManager}|${offline}`;
  const keyRef = useRef(sessionKey);
  const generation = useRef(0);
  if (keyRef.current !== sessionKey) { keyRef.current = sessionKey; generation.current += 1; }

  const reload = useCallback(async () => {
    if (!userId) return;
    const started = generation.current;
    let status: LegalStatus | null = null;
    try {
      status = await legalStatusQuery(authedFetch);
    } catch {
      // The banner is a courtesy; the server still decides.
    }
    if (generation.current !== started) return;
    setHeld({ userId, status });
  }, [userId, authedFetch]);

  useEffect(() => {
    if (!userId || !isManager || offline) { setHeld(null); return; }
    void reload();
    // One read per signed-in manager: authedFetch changes with the session and must not re-read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, isManager, offline]);

  const setStatus = useCallback((status: LegalStatus | null) => { if (userId) setHeld({ userId, status }); }, [userId]);
  const status = held && held.userId === userId && isManager && !offline ? held.status : null;
  const value = useMemo(() => ({ status, reload, setStatus }), [status, reload, setStatus]);
  return <LegalStatusContext.Provider value={value}>{children}</LegalStatusContext.Provider>;
}

export function useLegalStatus(): LegalStatusValue {
  return useContext(LegalStatusContext);
}
