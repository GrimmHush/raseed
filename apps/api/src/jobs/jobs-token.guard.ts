import { createHash, timingSafeEqual } from 'node:crypto';
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { DomainException } from '../common/errors/domain.exception';
import { getEnv } from '../config/env';

/**
 * The job route's only credential (M15, C17, A1, D-122): `Authorization: Bearer <JOBS_TOKEN>`, the secret the `backup`
 * cron holds. No tenant or platform session is involved.
 *
 * - `JOBS_TOKEN` unset: 404 NOT_FOUND, so the route looks absent (no boot guard; the release step sets it).
 * - Missing, malformed or wrong: 401 UNAUTHENTICATED, with nothing from the header in the answer or the log.
 *
 * Read per request (`getEnv()`), so rotating the token is an env change and a redeploy. The comparison is
 * `timingSafeEqual` over two SHA-256 digests: equal-length buffers whatever was sent, so neither the length nor the
 * content of the secret leaks through the time a refusal takes.
 */
@Injectable()
export class JobsTokenGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expected = getEnv().JOBS_TOKEN;
    if (!expected) throw DomainException.notFound('route');

    const header = context.switchToHttp().getRequest<Request>().header('authorization') ?? '';
    const match = /^Bearer ([^\s]+)$/i.exec(header);
    const sent = createHash('sha256').update(match?.[1] ?? '').digest();
    const want = createHash('sha256').update(expected).digest();
    if (!match || !timingSafeEqual(sent, want)) throw DomainException.unauthenticated();
    return true;
  }
}
