import { useCallback, useEffect, useRef, useState } from 'react';
import { ProjectStatus, type CurrencyValue, type HideableIssueField } from '@raseed/shared';
import { useApi, type Project, type ProjectLists } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { isNetworkFailure, projectFromCache, useCacheRead } from '../offline/cache';
import { earlyBalanceCheck } from '../offline/outbox';

// What the movement entry screens read (one item, or several), each from the server or, offline, from the reference cache.

interface EntrySettings {
  /** The active projects, or null while they load. */
  projects: Project[] | null;
  backdateLimitDays: number | null;
  hiddenIssueFields: HideableIssueField[];
  /** The currency read online or from the cached reference; the session's applies until it arrives. */
  readCurrency: CurrencyValue | null;
  loadError: string | null;
  reload: () => void;
}

export function useEntrySettings(): EntrySettings {
  const api = useApi();
  const { forError } = useErrorText();
  const { read } = useCacheRead();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [backdateLimitDays, setBackdateLimitDays] = useState<number | null>(null);
  const [hiddenIssueFields, setHiddenIssueFields] = useState<HideableIssueField[]>([]);
  const [readCurrency, setReadCurrency] = useState<CurrencyValue | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    // The limit only bounds the date input. Failing to read it must not stop a movement being entered:
    // the server enforces the limit either way.
    // The same read carries the currency label beside prices; unread (an older server or cache has none), the session's applies.
    read(async () => (await api.me()).company, (r) => r.data.company)
      .then((company) => { if (live) { setBackdateLimitDays(company.backdateLimitDays); setReadCurrency(company.currency ?? null); } })
      .catch(() => undefined);
    // Which issue fields the company hides (D-036); every role may read it. Unread, nothing is hidden: presentation only.
    read(async () => (await api.getCompany()).hiddenIssueFields ?? [], (r) => r.data.company.hiddenIssueFields as HideableIssueField[])
      .then((hidden) => { if (live) setHiddenIssueFields(hidden); })
      .catch(() => undefined);
    void (async () => {
      try {
        const list = await read(async () => (await api.listProjects()).projects, (r) => r.data.projects.map(projectFromCache));
        if (!live) return;
        // An archived project refuses writes, so it is not offered; the server refuses it regardless.
        setProjects(list.filter((p) => p.status === ProjectStatus.ACTIVE));
        setLoadError(null);
      } catch (failure) {
        if (live) setLoadError(forError(failure));
      }
    })();
    return () => { live = false; };
  }, [api, forError, attempt, read]);

  const reload = useCallback(() => { setLoadError(null); setAttempt((n) => n + 1); }, []);
  return { projects, backdateLimitDays, hiddenIssueFields, readCurrency, loadError, reload };
}

/**
 * The block, floor and element lists of a project, read while `wanted`; null until they are. A different project's lists
 * are never answered for this one. A failed read leaves the tags free text: the server's check
 * (TAG_NOT_IN_PROJECT_LIST) is the one that constrains them, and it still runs.
 */
export function useProjectLists(projectId: string, wanted: boolean): ProjectLists | null {
  const api = useApi();
  const { read } = useCacheRead();
  const [listed, setListed] = useState<{ projectId: string; lists: ProjectLists } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    read(() => api.getProjectLists(projectId), (r) => r.data.projectLists[projectId]).then(
      (lists) => { if (live) setListed({ projectId, lists }); },
      () => { if (live) setListed({ projectId, lists: { BLOCK: [], FLOOR: [], ELEMENT: [] } }); },
    );
    return () => { live = false; };
  }, [api, wanted, projectId, read]);
  return listed?.projectId === projectId ? listed.lists : null;
}

/**
 * The balance behind the "Available" line and the over-issue warning: an early look, never a decision. Null while it is
 * read or when it cannot be; a stale answer is never given for another item or project. `reload` reads it again.
 */
export function useAvailable(itemId: string | undefined, projectId: string): { available: string | null; reload: () => Promise<void> } {
  const api = useApi();
  const { offline } = useCacheRead();
  const userId = useAuth().session?.user.id;
  const [cached, setCached] = useState<{ key: string; qty: string } | null>(null);
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const run = ++latest.current;
    if (!itemId || !projectId) {
      setCached(null);
      return;
    }
    // Offline, the figure is the cached balance less what this user has queued out, plus what they queued in (D-046).
    const fromCache = async () => {
      if (!userId) return null;
      const check = await earlyBalanceCheck({ userId, projectId, itemId, qty: '0' });
      return check.available;
    };
    try {
      const qty = offline ? await fromCache() : (await api.stockBalance(itemId, projectId)).qty;
      if (run === latest.current) setCached(qty === null ? null : { key: `${itemId}:${projectId}`, qty });
    } catch (failure) {
      // No cache means no early warning. The server still decides, so this is not worth interrupting entry for.
      const qty = isNetworkFailure(failure) ? await fromCache().catch(() => null) : null;
      if (run === latest.current) setCached(qty === null ? null : { key: `${itemId}:${projectId}`, qty });
    }
  }, [api, itemId, projectId, offline, userId]);
  useEffect(() => { void reload(); }, [reload]);
  return { available: itemId && cached?.key === `${itemId}:${projectId}` ? cached.qty : null, reload };
}
