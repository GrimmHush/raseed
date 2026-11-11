import { useMemo, useRef } from 'react';
import type { CreateProjectInput, ProjectStatusValue } from '@raseed/shared';
import { useAuth } from '../auth/AuthProvider';

/**
 * The one typed layer over the API. A component never calls `authedFetch` itself:
 * it calls a method here, so the request shape, the response type and the path of
 * every endpoint live in exactly one place.
 *
 * Conventions for adding an endpoint (Tasks 12 to 14 extend this file):
 *  - one method per endpoint, named for what it does, taking one typed argument
 *    (the shared zod schema's input type for a write) and returning the response type;
 *  - response types are written out here from what the API sends, not inferred;
 *  - methods throw `ApiError` untouched. Turning a code into text is the caller's
 *    job, through `useErrorText`;
 *  - no business logic: a method sends and receives, nothing more.
 */
export type Fetcher = <T>(path: string, init?: RequestInit) => Promise<T>;

const json = (method: 'POST' | 'PATCH', body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});

type QueryValue = string | number | boolean | null | undefined;

/**
 * Builds a query string ("?a=1&b=x", or "" when nothing is set) for a GET path.
 * null, undefined and '' are left out, so a cleared filter does not send `q=`.
 * Values are encoded; `false` and 0 are real values and are kept.
 */
export function qs(params: Record<string, QueryValue>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export interface Project {
  id: string;
  name: string;
  status: ProjectStatusValue;
  extraSeats: number;
  storekeeperCanEnterPrices: boolean;
  requireApprovalOverPlan: boolean;
  createdAt: string;
  updatedAt: string;
}

/** `max` is null on a plan with no project limit. */
export interface ProjectUsage {
  used: number;
  max: number | null;
}

export interface ProjectList {
  projects: Project[];
  /** Present only for company-wide roles; the plan limit is not a STOREKEEPER's or ACCOUNTANT's business (section 4). */
  usage?: ProjectUsage;
}

export function createApi(fetcher: Fetcher) {
  return {
    listProjects: () => fetcher<ProjectList>('/projects'),
    createProject: (input: CreateProjectInput) => fetcher<Project>('/projects', json('POST', input)),
  };
}

export type Api = ReturnType<typeof createApi>;

/**
 * The API bound to the signed-in session. The returned object keeps the same
 * identity for the life of the component, so it is safe in an effect's
 * dependency list: `authedFetch` itself changes whenever the access token is
 * refreshed, and depending on it would refetch on every refresh.
 */
export function useApi(): Api {
  const { authedFetch } = useAuth();
  const latest = useRef<Fetcher>(authedFetch);
  latest.current = authedFetch;
  return useMemo(() => createApi((path, init) => latest.current(path, init)), []);
}
