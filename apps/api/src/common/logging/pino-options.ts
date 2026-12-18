import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Params } from 'nestjs-pino';
import pino, { type DestinationStream } from 'pino';
import type { Env } from '../../config/env';
import type { LogShipper } from './log-shipper';

type LoggedRequest = IncomingMessage & {
  id?: unknown;
  requestId?: string;
  originalUrl?: string;
  auth?: { sub: string; cid: string };
  route?: { path?: string };
  baseUrl?: string;
};

/** The path without its query string: a query may carry an email or a token. */
function pathOf(req: LoggedRequest): string {
  return (req.originalUrl ?? req.url ?? '').split('?')[0] ?? '';
}

function flatten(req: LoggedRequest, res: ServerResponse, val: { responseTime?: number }): object {
  return {
    reqId: req.id,
    method: req.method,
    path: pathOf(req),
    route: req.route?.path === undefined ? undefined : `${req.baseUrl ?? ''}${req.route.path}`,
    statusCode: res.statusCode,
    responseTime: val.responseTime,
    userAgent: req.headers?.['user-agent'],
  };
}

/**
 * pino-http options for the request log (M9, checklist 16): one JSON line per request, the request id
 * `RequestIdMiddleware` already set, and nothing else a caller controls. Serializers are whitelists, so
 * a header, body or query string is never logged even if a new one appears; `redact` is the backup.
 * `shipper` (M20, D-188): `logShipperFromEnv`, or null when log shipping is off.
 */
export function buildPinoHttpOptions(env: Pick<Env, 'NODE_ENV' | 'LOG_LEVEL'>, stream?: DestinationStream, shipper?: LogShipper | null): Params {
  return {
    pinoHttp: {
      level: env.LOG_LEVEL ?? (env.NODE_ENV === 'test' ? 'silent' : 'info'),
      // M20 (D-188): with Better Stack configured, every line also goes to the shipper. Both streams take every level;
      // the logger's `level` above still decides what is written at all. Stdout stays `pino.destination(1)`, the same
      // asynchronous SonicBoom destination pino uses by default (flushed on exit).
      stream: shipper
        ? pino.multistream([
            { level: 'trace', stream: stream ?? pino.destination(1) },
            { level: 'trace', stream: shipper },
          ])
        : stream,
      // Railway reads a string level; pino's numeric `40` shows as `info` there, so a level filter misses
      // warnings and errors. The Nest Logger shares this pino instance, so app log lines get the label too.
      formatters: { level: (label) => ({ level: label }) },
      genReqId: (req) => (req as LoggedRequest).requestId ?? 'no-request-id',
      customProps: (req) => {
        const { auth } = req as LoggedRequest;
        return auth ? { companyId: auth.cid, userId: auth.sub } : {};
      },
      // Whitelist, not blacklist: pino-http's default req/res serializers would log every header. The
      // line is flattened below instead, so these two keys stay out of it.
      serializers: { req: () => undefined, res: () => undefined },
      customSuccessObject: (req, res, val) => flatten(req as LoggedRequest, res, val),
      customErrorObject: (req, res, _err, val) => flatten(req as LoggedRequest, res, val),
      redact: {
        paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]', 'req.body', 'res.body'],
        remove: true,
      },
      // The healthcheck fires every few seconds; it would drown the log.
      autoLogging: { ignore: (req) => ((req as LoggedRequest).originalUrl ?? req.url ?? '').startsWith('/health') },
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
    },
  };
}
