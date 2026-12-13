import { SetMetadata } from '@nestjs/common';
import { Role, type RoleValue } from '@raseed/shared';

export const ROLES_KEY = 'raseed:roles';
/**
 * Restricts a route to these roles. Every tenant route needs this or `@AnyTenantRole()`: RolesGuard
 * refuses one with neither (M14-h, deny by default). Put it on the handler, not the class, unless every
 * route the class will ever have shares the roles.
 */
export const Roles = (...roles: RoleValue[]) => SetMetadata(ROLES_KEY, roles);
/**
 * Admits every tenant role: a deliberate, reviewed choice (the role matrix, `test/fixtures/role-matrix.ts`),
 * not a default. Scope, where there is one, is the service's. On a handler only, never a class, so a new
 * route on the same controller still has to declare its own.
 */
export const AnyTenantRole = () =>
  Roles(Role.MANAGEMENT, Role.STORES_MANAGER, Role.STOREKEEPER, Role.ACCOUNTANT);
