import { act, render } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearLocalUserState } from '../offline/localUserState';
import { usePersistedFilters, type PersistedFilters } from './usePersistedFilters';

const auth = vi.hoisted(() => ({ userId: 'user-a' as string | null }));
vi.mock('../auth/AuthProvider', () => ({
  useAuth: () => ({ session: auth.userId ? { user: { id: auth.userId } } : null }),
}));

const KEYS = ['status', 'projectId'] as const;
type Api = PersistedFilters<(typeof KEYS)[number]>;

interface Probe {
  api: Api;
  search: string;
  firstValues: Api['values'] | null;
  navType: string;
  renders: Api['values'][];
}

function mount(initial: string, screen = 'transfers', options?: { enabled?: boolean }) {
  const probe = { api: null as unknown as Api, search: '', firstValues: null as Api['values'] | null, navType: '', renders: [] } as Probe;
  function Screen() {
    const api = usePersistedFilters(screen, KEYS, options);
    const location = useLocation();
    probe.api = api;
    probe.search = location.search;
    probe.navType = useNavigationType();
    probe.renders.push(api.values);
    probe.firstValues ??= api.values;
    return null;
  }
  render(
    <MemoryRouter initialEntries={[initial]}>
      <Screen />
    </MemoryRouter>,
  );
  return probe;
}

const key = (user: string, screen: string) => `raseed.filters.${user}.${screen}`;
const seed = (value: unknown, user = 'user-a', screen = 'transfers') =>
  localStorage.setItem(key(user, screen), typeof value === 'string' ? value : JSON.stringify(value));

describe('usePersistedFilters', () => {
  beforeEach(() => {
    localStorage.clear();
    auth.userId = 'user-a';
  });

  it('restores stored filters when the address has none', () => {
    seed({ status: 'IN_TRANSIT', projectId: 'p1' });
    const probe = mount('/transfers');
    expect(probe.api.values).toEqual({ status: 'IN_TRANSIT', projectId: 'p1' });
    expect(new URLSearchParams(probe.search).get('status')).toBe('IN_TRANSIT');
    expect(new URLSearchParams(probe.search).get('projectId')).toBe('p1');
  });

  it('the first render already holds the restored filters', () => {
    seed({ status: 'IN_TRANSIT' });
    const probe = mount('/transfers');
    expect(probe.firstValues).toEqual({ status: 'IN_TRANSIT', projectId: null });
  });

  it('the address beats stored filters (a deep link)', () => {
    seed({ status: 'Y' });
    const probe = mount('/transfers?status=X');
    expect(probe.api.values.status).toBe('X');
    expect(probe.search).toBe('?status=X');
    expect(probe.firstValues?.status).toBe('X');
  });

  it('across the renders after a restore, a restored key is never null', () => {
    seed({ status: 'IN_TRANSIT', projectId: 'p1' });
    const probe = mount('/transfers');
    expect(probe.renders.length).toBeGreaterThan(1);
    for (const values of probe.renders) expect(values).toEqual({ status: 'IN_TRANSIT', projectId: 'p1' });
  });

  it('a restore of only empty values is spent once the address carries the empty keys', () => {
    seed({ status: '' });
    const probe = mount('/transfers');
    expect(probe.search).toBe('?status=');
    act(() => probe.api.set('status', null));
    expect(probe.api.values.status).toBeNull();
  });

  it('a partial address suppresses restoring the other stored keys (R5)', () => {
    seed({ status: 'A' });
    const probe = mount('/transfers?projectId=p');
    expect(probe.api.values).toEqual({ status: null, projectId: 'p' });
    expect(probe.search).toBe('?projectId=p');
  });

  it('restore, set and setMany replace the history entry', () => {
    seed({ status: 'A' });
    const probe = mount('/transfers');
    expect(probe.navType).toBe('REPLACE');
    const fresh = mount('/transfers?x=1', 'other');
    expect(fresh.navType).toBe('POP');
    act(() => fresh.api.set('status', 'B'));
    expect(fresh.navType).toBe('REPLACE');
    act(() => fresh.api.setMany({ projectId: 'p' }, { drop: ['x'] }));
    expect(fresh.navType).toBe('REPLACE');
  });

  it('stores per user and per screen', () => {
    const a = mount('/transfers');
    act(() => a.api.set('status', 'RECEIVED'));
    expect(JSON.parse(localStorage.getItem(key('user-a', 'transfers'))!)).toEqual({ status: 'RECEIVED' });
    auth.userId = 'user-b';
    expect(mount('/transfers').api.values.status).toBeNull();
    auth.userId = 'user-a';
    expect(mount('/transfers', 'audit').api.values.status).toBeNull();
  });

  it('keeps other address keys when setting', () => {
    const probe = mount('/transfers?sort=name&from=2026-12-01');
    act(() => probe.api.set('status', 'X'));
    const params = new URLSearchParams(probe.search);
    expect(params.get('sort')).toBe('name');
    expect(params.get('from')).toBe('2026-12-01');
    expect(params.get('status')).toBe('X');
    expect(localStorage.getItem(key('user-a', 'transfers'))).toBe(JSON.stringify({ status: 'X' }));
  });

  it('setMany drops the given keys in the same write', () => {
    const probe = mount('/transfers?sort=name&dir=desc&status=A');
    act(() => probe.api.setMany({ status: 'B', projectId: 'p' }, { drop: ['sort', 'dir'] }));
    const params = new URLSearchParams(probe.search);
    expect(params.has('sort')).toBe(false);
    expect(params.has('dir')).toBe(false);
    expect(params.get('status')).toBe('B');
    expect(params.get('projectId')).toBe('p');
  });

  it('a cleared value stays an empty key', () => {
    const probe = mount('/transfers?status=A');
    act(() => probe.api.set('status', ''));
    expect(probe.api.values.status).toBe('');
    expect(probe.search).toBe('?status=');
    expect(JSON.parse(localStorage.getItem(key('user-a', 'transfers'))!)).toEqual({ status: '' });
  });

  it('removing a key and nothing else clears the stored record, and the stored value does not come back', () => {
    seed({ status: 'A' });
    const probe = mount('/transfers');
    act(() => probe.api.set('status', null));
    expect(probe.api.values.status).toBeNull();
    expect(localStorage.getItem(key('user-a', 'transfers'))).toBeNull();
  });

  it('does nothing when disabled', () => {
    seed({ status: 'A' });
    const probe = mount('/transfers', 'transfers', { enabled: false });
    expect(probe.api.values.status).toBeNull();
    expect(probe.search).toBe('');
    act(() => probe.api.set('projectId', 'p'));
    expect(probe.api.values.projectId).toBe('p');
    expect(localStorage.getItem(key('user-a', 'transfers'))).toBe(JSON.stringify({ status: 'A' }));
  });

  it('drops a stored value that is not a string or is too long', () => {
    seed({ status: 5, projectId: 'x'.repeat(201), other: 'ignored' });
    expect(mount('/transfers').api.values).toEqual({ status: null, projectId: null });
    localStorage.clear();
    seed('not json');
    expect(mount('/transfers').api.values).toEqual({ status: null, projectId: null });
    localStorage.clear();
    seed({ status: 'ok', projectId: 'y'.repeat(200), other: 'ignored' });
    const probe = mount('/transfers');
    expect(probe.api.values.status).toBe('ok');
    expect(probe.api.values.projectId).toHaveLength(200);
    expect(probe.search).not.toContain('other');
  });

  it('sign-out clears stored filters', () => {
    seed({ status: 'A' });
    seed({ status: 'B' }, 'user-b', 'audit');
    localStorage.setItem('raseed.locale', 'ar');
    clearLocalUserState();
    expect(localStorage.getItem(key('user-a', 'transfers'))).toBeNull();
    expect(localStorage.getItem(key('user-b', 'audit'))).toBeNull();
    expect(localStorage.getItem('raseed.locale')).toBe('ar');
  });
});
