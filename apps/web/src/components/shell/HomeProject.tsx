import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { liveQuery } from 'dexie';
import { COMPANY_WIDE_ROLES } from '@raseed/shared';
import { useAuth } from '../../auth/AuthProvider';
import { readReference } from '../../offline/reference';

const HomeProjectContext = createContext<string | null>(null);

/**
 * The home project's name for a single-project role (checklist 01: the current project always visible), or null.
 * The session holds only `homeProjectId`; the name comes from the offline reference cache (D-045), which
 * `GET /sync/reference` fills for every role and which holds the user's ACTIVE projects. A live query, so a cache
 * written later (a first sign-in) still shows, and one cleared at sign-out (`clearSessionData`) hides it.
 *
 * Mounted once in TenantApp, not in AppShell: the shell remounts on every route, and a name read afresh on each mount
 * would pop in after the first paint and reflow the header on every navigation. The name is held with the user and
 * project it was read for, so another session (a sign-out, a switch of user) never sees it, not even for one render.
 */
export function HomeProjectProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const scoped = !!session && !(COMPANY_WIDE_ROLES as readonly string[]).includes(session.user.role);
  const homeProjectId = scoped ? session.user.homeProjectId : null;
  const key = userId && homeProjectId ? `${userId}:${homeProjectId}` : null;
  const [read, setRead] = useState<{ key: string; name: string | null } | null>(null);

  useEffect(() => {
    if (!key || !userId || !homeProjectId) return undefined;
    const subscription = liveQuery(() => readReference(userId)).subscribe({
      next: (reference) => setRead({ key, name: reference?.data.projects.find((p) => p.id === homeProjectId)?.name ?? null }),
      error: () => setRead({ key, name: null }),
    });
    return () => subscription.unsubscribe();
  }, [key, userId, homeProjectId]);

  const name = key !== null && read?.key === key ? read.name : null;
  return <HomeProjectContext.Provider value={name}>{children}</HomeProjectContext.Provider>;
}

/** The signed-in single-project role's project name, from HomeProjectProvider; null outside it or when unknown. */
export function useHomeProjectName(): string | null {
  return useContext(HomeProjectContext);
}
