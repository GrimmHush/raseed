import { SetMetadata } from '@nestjs/common';
import type { RoleValue } from '@raseed/shared';

export const ROLES_KEY = 'raseed:roles';
/** Restricts a route to these roles. Absent means any authenticated role. */
export const Roles = (...roles: RoleValue[]) => SetMetadata(ROLES_KEY, roles);
