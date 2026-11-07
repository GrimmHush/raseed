import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import { Role } from '@raseed/shared';
import { RolesGuard } from './roles.guard';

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

  it('allows any authenticated role when no @Roles is set', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
    expect(guard.canActivate(contextFor(Role.STOREKEEPER))).toBe(true);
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
