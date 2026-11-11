import { useMemo, useRef } from 'react';
import type {
  CreateCategoryInput,
  CreateItemInput,
  CreateProjectInput,
  CreateUserInput,
  ProjectStatusValue,
  RoleValue,
  UpdateItemInput,
  UpdateUserInput,
} from '@raseed/shared';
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

/** Never carries a password hash, session version or device id: the API does not select them. */
export interface User {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: RoleValue;
  homeProjectId: string | null;
  locale: string;
  active: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SeatUsage {
  used: number;
  total: number;
}

export interface UserList {
  users: User[];
  /**
   * For `?projectId`, else the caller's own home project, else null: a MANAGEMENT
   * user with no home project, before any project exists. Not an error.
   */
  seats: SeatUsage | null;
}

/** The only response that ever carries `temporaryPassword`; it is shown once and never sent again. */
export interface CreatedUser {
  user: User;
  temporaryPassword: string;
}

/** `reauthRequired` is the server's decision: the role or home project changed. */
export interface UserChange {
  user: User;
  reauthRequired: boolean;
}

/** Either name may be null: an item or category has at least one, not necessarily both. */
export interface Category {
  id: string;
  nameEn: string | null;
  nameAr: string | null;
}

/** Quantities are decimal strings on the wire, never numbers. */
export interface Item {
  id: string;
  code: string;
  nameEn: string | null;
  nameAr: string | null;
  categoryId: string;
  unit: string;
  minQty: string | null;
  tracksExpiry: boolean;
  dimensions: string | null;
  pcsPerBox: number | null;
  m2PerBox: string | null;
  imageUrl: string | null;
  notes: string | null;
  customFields: Record<string, string | number | boolean | null> | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * One item as GET /catalog/items/:id returns it. `hasMovements` freezes the code (section 7.1). It is
 * optional here on purpose: a missing signal leaves the code field editable and the API's
 * ITEM_CODE_IMMUTABLE refuses, because the disabled field is a courtesy and the refusal is the guarantee.
 */
export interface ItemDetail extends Item {
  hasMovements?: boolean;
}

export interface ItemPage {
  items: Item[];
  /** Null on the last page. */
  nextCursor: string | null;
}

export interface ItemListParams {
  /** Matched against code, English name and Arabic name at once; the server escapes % and _. */
  q?: string;
  cursor?: string;
}

export function createApi(fetcher: Fetcher) {
  return {
    listProjects: () => fetcher<ProjectList>('/projects'),
    createProject: (input: CreateProjectInput) => fetcher<Project>('/projects', json('POST', input)),
    listUsers: (projectId?: string) => fetcher<UserList>(`/users${qs({ projectId })}`),
    createUser: (input: CreateUserInput) => fetcher<CreatedUser>('/users', json('POST', input)),
    updateUser: (id: string, input: UpdateUserInput) => fetcher<UserChange>(`/users/${id}`, json('PATCH', input)),
    // These two POST with no body and answer 201 (NestJS's POST default), with the same shape as an update.
    deactivateUser: (id: string) => fetcher<UserChange>(`/users/${id}/deactivate`, { method: 'POST' }),
    reactivateUser: (id: string) => fetcher<UserChange>(`/users/${id}/reactivate`, { method: 'POST' }),
    listCategories: () => fetcher<Category[]>('/catalog/categories'),
    listItems: (params: ItemListParams = {}) => fetcher<ItemPage>(`/catalog/items${qs({ ...params })}`),
    getItem: (id: string) => fetcher<ItemDetail>(`/catalog/items/${id}`),
    createItem: (input: CreateItemInput) => fetcher<Item>('/catalog/items', json('POST', input)),
    /** A blank or null name clears it; an omitted field is left as it is. */
    updateItem: (id: string, input: UpdateItemInput) => fetcher<Item>(`/catalog/items/${id}`, json('PATCH', input)),
    createCategory: (input: CreateCategoryInput) => fetcher<Category>('/catalog/categories', json('POST', input)),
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
