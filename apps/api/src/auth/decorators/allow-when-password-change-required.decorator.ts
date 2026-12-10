import { SetMetadata } from '@nestjs/common';

export const ALLOW_WHEN_PASSWORD_CHANGE_REQUIRED_KEY = 'raseed:allowWhenPasswordChangeRequired';

/**
 * M8 Task 9: a route a user with `mustChangePassword` may still call. Every other authenticated route is
 * refused 403 PASSWORD_CHANGE_REQUIRED by `TenantSessionCheck.verify`, which denies unless told otherwise.
 * Exactly four routes carry it (change-password, logout, GET /me, PATCH /me/locale); the route-inventory
 * test (test/password-gate.e2e-spec.ts) pins that list, so adding a fifth is a reviewed decision.
 */
export const AllowWhenPasswordChangeRequired = () => SetMetadata(ALLOW_WHEN_PASSWORD_CHANGE_REQUIRED_KEY, true);
