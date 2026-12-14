import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Augments the global Express namespace (which @types/express builds Request on).
// 'express-serve-static-core' is not resolvable from here under pnpm's strict layout.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId?: string;
    }
  }
}

/**
 * Gives the request its id once, and says it in the `x-request-id` response header. An inbound id is honoured only
 * when it is a well-formed UUID: it lands in log lines and in error bodies, so an arbitrary header value would let a
 * caller inject newlines into the log stream. A request that already has an id keeps it.
 *
 * M15 (C9, D-127): `configureApp` calls this first of all, before any body parser, so an error a parser raises (a body
 * that is not JSON, one past its limit, an aborted upload) carries the same id in its body as in its header.
 */
export function assignRequestId(
  req: { requestId?: string; header(name: string): string | undefined },
  res: { setHeader(name: string, value: string): unknown },
): string {
  if (req.requestId === undefined) {
    const supplied = req.header('x-request-id');
    req.requestId = supplied && UUID_RE.test(supplied) ? supplied : randomUUID();
    res.setHeader('x-request-id', req.requestId);
  }
  return req.requestId;
}

/** For an app built without `configureApp` (a unit-test module); a no-op once `configureApp`'s layer ran. */
@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    assignRequestId(req, res);
    next();
  }
}
