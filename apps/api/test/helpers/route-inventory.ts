import { randomUUID } from 'node:crypto';
import { RequestMethod, type INestApplication } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import type { RoleValue } from '@raseed/shared';
import { IS_PUBLIC_KEY } from '../../src/auth/decorators/public.decorator';
import { ROLES_KEY } from '../../src/auth/decorators/roles.decorator';
import { classifyAccess, marksOf, type SubscriptionAccess } from '../../src/billing/subscription-access.decorators';
import { ZodValidationPipe } from '../../src/common/pipes/zod-validation.pipe';

export interface Route {
  /** `METHOD /path`, e.g. `GET /reports/:id.pdf`. */
  key: string;
  method: string;
  path: string;
  isPublic: boolean;
  roles?: readonly RoleValue[];
  access: SubscriptionAccess;
  /** Whether a boolean metadata key (handler over class) is set on this route, e.g. a gate's allow marker. */
  flag: (key: string) => boolean;
  /** Whether `@UseGuards(guard)` is on this route, on the handler or its class (e.g. `PlatformAuthGuard`). */
  usesGuard: (guard: abstract new (...args: never[]) => unknown) => boolean;
  /**
   * The route's `@Body()`: absent when it takes none. `schema` is the zod schema of its `ZodValidationPipe` (or a
   * subclass), read from the pipe; undefined when the body is parsed some other way (a custom pipe, or by hand).
   */
  body?: { schema?: unknown };
}

/**
 * Every controller route, read from Nest's own metadata: a new route is in this list without anyone adding it.
 * The app must be built with `DiscoveryModule` (`createTestApp([DiscoveryModule])`).
 */
export function discoverRoutes(app: INestApplication): Route[] {
  const discovery = app.get(DiscoveryService);
  const scanner = app.get(MetadataScanner);
  const reflector = app.get(Reflector);
  const routes: Route[] = [];
  for (const wrapper of discovery.getControllers()) {
    const type = wrapper.metatype as (new (...args: never[]) => unknown) | undefined;
    if (!type || !wrapper.instance) continue;
    const prefixes = ([] as string[]).concat(Reflect.getMetadata(PATH_METADATA, type) ?? '');
    const proto = Object.getPrototypeOf(wrapper.instance) as Record<string, (...args: never[]) => unknown>;
    for (const name of scanner.getAllMethodNames(proto)) {
      const handler = proto[name]!;
      const paths: string[] | string | undefined = Reflect.getMetadata(PATH_METADATA, handler);
      const methodId: RequestMethod | undefined = Reflect.getMetadata(METHOD_METADATA, handler);
      if (paths === undefined || methodId === undefined) continue;
      const method = RequestMethod[methodId];
      const flag = (key: string) => reflector.getAllAndOverride<boolean | undefined>(key, [handler, type]) === true;
      const roles = reflector.getAllAndOverride<RoleValue[] | undefined>(ROLES_KEY, [handler, type]);
      const access = classifyAccess(method, marksOf(reflector, [handler, type]));
      const guards: unknown[] = [handler, type].flatMap((t) => (Reflect.getMetadata(GUARDS_METADATA, t) as unknown[] | undefined) ?? []);
      const usesGuard = (guard: abstract new (...args: never[]) => unknown) => guards.includes(guard);
      const body = bodyOf(type, name);
      for (const prefix of prefixes) {
        for (const p of ([] as string[]).concat(paths)) {
          const path = `/${[prefix, p].filter((s) => s && s !== '/').join('/')}`.replace(/\/+/g, '/');
          routes.push({ key: `${method} ${path}`, method, path, isPublic: flag(IS_PUBLIC_KEY), roles, access, flag, usesGuard, body });
        }
      }
    }
  }
  return routes;
}

/** The handler's `@Body()` argument and the zod schema its pipe validates against, if there is one. */
function bodyOf(type: object, name: string): Route['body'] {
  // Nest keeps parameter decorators on the controller class, keyed by the method name.
  const args = (Reflect.getMetadata(ROUTE_ARGS_METADATA, type, name) ?? {}) as Record<string, { pipes?: unknown[] }>;
  const entry = Object.entries(args).find(([key]) => Number(key.split(':')[0]) === RouteParamtypes.BODY);
  if (!entry) return undefined;
  const pipe = (entry[1].pipes ?? []).find((p): p is ZodValidationPipe<unknown> => p instanceof ZodValidationPipe);
  return { schema: pipe ? (pipe as unknown as { schema: unknown }).schema : undefined };
}

/** The `:param` names in a route path, in order. */
export const pathParams = (path: string): string[] => [...path.matchAll(/:(\w+)/g)].map((m) => m[1]!);

/** Path parameters filled with random uuids: for gates that refuse before every pipe, where their shape cannot matter. */
export const fill = (path: string): string => path.replace(/:(\w+)/g, () => randomUUID());
