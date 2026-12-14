import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import { Role } from '@raseed/shared';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { RolesGuard } from './roles.guard';

/** Answers each metadata key on its own, so the guard's public check cannot ride on the roles value. */
function metadata(reflector: Reflector, values: { roles?: unknown; isPublic?: boolean }): void {
  jest.spyOn(reflector, 'getAllAndOverride').mockImplementation(((key: string) => {
    if (key === ROLES_KEY) return values.roles;
    if (key === IS_PUBLIC_KEY) return values.isPublic;
    return undefined;
  }) as never);
}

function contextFor(role: string): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ auth: { role } }) }),
    getHandler: () => () => undefined,
    getClass: () => class {},
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  let reflector: Reflector;
  let guard: RolesGuard;

  beforeEach(() => {
    reflector = new Reflector();
    guard = new RolesGuard(reflector);
  });

  // M14-h: deny by default. A tenant route must say who it admits, with @Roles or @AnyTenantRole.
  it.each([
    ['no @Roles', undefined],
    ['an empty @Roles()', []],
  ])('refuses a tenant route with no role metadata (%s)', (_label, roles) => {
    metadata(reflector, { roles });
    expect(() => guard.canActivate(contextFor(Role.MANAGEMENT))).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN', details: { reason: 'NO_ROLE_DECLARED' } }) as never,
    );
  });

  it('admits a @Public route with no role metadata (no tenant role to check: sign-in, platform, webhooks)', () => {
    metadata(reflector, { roles: undefined, isPublic: true });
    const anonymous = { switchToHttp: () => ({ getRequest: () => ({}) }), getHandler: () => () => undefined, getClass: () => class {} } as unknown as ExecutionContext;
    expect(guard.canActivate(anonymous)).toBe(true);
  });

  it('allows a listed role', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue([Role.STORES_MANAGER, Role.MANAGEMENT]);
    expect(guard.canActivate(contextFor(Role.MANAGEMENT))).toBe(true);
  });

  it('rejects an unlisted role with FORBIDDEN', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue([Role.STORES_MANAGER]);
    expect(() => guard.canActivate(contextFor(Role.STOREKEEPER))).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN' }) as never,
    );
  });

  it('rejects when there is no auth payload at all', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue([Role.MANAGEMENT]);
    const ctx = { switchToHttp: () => ({ getRequest: () => ({}) }), getHandler: () => () => undefined, getClass: () => class {} } as unknown as ExecutionContext;
    expect(() => guard.canActivate(ctx)).toThrow();
  });
});
