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

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const supplied = req.header('x-request-id');
    // An inbound id is honoured only when it is a well-formed UUID: it lands
    // in log lines, so an arbitrary header value would let a caller inject
    // newlines into the log stream.
    req.requestId = supplied && UUID_RE.test(supplied) ? supplied : randomUUID();
    res.setHeader('x-request-id', req.requestId);
    next();
  }
}
