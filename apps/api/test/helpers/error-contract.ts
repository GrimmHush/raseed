import type { INestApplication } from '@nestjs/common';
import { apiErrorSchema, ERROR_HTTP_STATUS, type ErrorCode } from '@raseed/shared';

/**
 * M15 (C8, C9, C10, D-127): the e2e error contract. `createTestApp` installs `installErrorContract` as the app's first
 * layer, so every e2e file is a contract test: each response with a status of 400 or more must be written with
 * `res.json`, parse as `apiErrorSchema` (strict: no extra key, a known code, a request id), carry the request id the
 * app gave the request (its `x-request-id` header) and nothing else, and have a status ERROR_HTTP_STATUS lists for
 * its code. A breach is recorded, not thrown (the response still goes out, so the test that made it sees what it
 * always saw); `test/setup-error-contract.ts` fails the file in `afterAll` if anything was recorded.
 *
 * Fix the producer, never this check. A route that legitimately answers another shape is allowlisted below by path,
 * with why.
 */

/** Paths whose 4xx/5xx bodies are not API errors. */
const ALLOWLIST: { path: RegExp; why: string }[] = [
  // The readiness probe answers 503 with its own { status, checks } body for Railway's healthcheck (D-077), never an
  // API error: no client reads it as one.
  { path: /^\/health\/ready$/, why: 'readiness probe body' },
];

/** Where the breaches are kept: one jest file = one global context, so this is per file. */
const KEY = '__raseedErrorContractBreaches';

export function errorContractBreaches(): string[] {
  const g = globalThis as unknown as Record<string, string[] | undefined>;
  return (g[KEY] ??= []);
}

function record(breach: string): void {
  errorContractBreaches().push(breach);
}

interface Req { method?: string; originalUrl?: string; url?: string }
interface Res {
  statusCode: number;
  json: (body: unknown) => unknown;
  getHeader(name: string): unknown;
  on(event: 'finish', listener: () => void): unknown;
}

/** The checks on one error body; an empty list when it keeps the contract. Exported for its own test. */
export function contractBreaches(status: number, body: unknown, headerRequestId: unknown): string[] {
  const out: string[] = [];
  const parsed = apiErrorSchema.safeParse(body);
  if (!parsed.success) {
    out.push(`not an apiErrorSchema body: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'} ${i.code}${i.code === 'unrecognized_keys' ? ` ${(i as { keys: string[] }).keys.join(',')}` : ''}`).join('; ')}`);
    return out;
  }
  if (parsed.data.requestId !== headerRequestId) out.push(`requestId ${JSON.stringify(parsed.data.requestId)} is not the x-request-id header ${JSON.stringify(headerRequestId)}`);
  const statuses = ERROR_HTTP_STATUS[parsed.data.code as ErrorCode];
  if (!statuses.includes(status)) out.push(`${parsed.data.code} answered ${status}; ERROR_HTTP_STATUS lists [${statuses.join(', ')}]`);
  return out;
}

export function installErrorContract(app: INestApplication): void {
  app.use(function errorContract(req: Req, res: Res, next: () => void) {
    const path = (req.originalUrl ?? req.url ?? '').split('?')[0] ?? '';
    if (ALLOWLIST.some((a) => a.path.test(path))) return next();
    const where = () => `${req.method} ${path} -> ${res.statusCode}`;
    let viaJson = false;
    const json = res.json.bind(res);
    res.json = (body: unknown) => {
      if (res.statusCode >= 400) {
        viaJson = true;
        for (const b of contractBreaches(res.statusCode, body, res.getHeader('x-request-id'))) record(`${where()}: ${b} -- body ${JSON.stringify(body).slice(0, 300)}`);
      }
      return json(body);
    };
    // An error answered some other way (res.send, res.end) would otherwise pass unseen.
    res.on('finish', () => {
      if (res.statusCode >= 400 && !viaJson) record(`${where()}: an error answered without res.json`);
    });
    next();
  });
}

/**
 * An error body without its request id, for a test comparing two answers that must not tell two cases apart (an
 * unknown account and a known one, a forged token and a garbage one): the id differs per request by design and says
 * nothing about either case.
 */
export function withoutRequestId(body: unknown): unknown {
  if (typeof body !== 'object' || body === null) return body;
  const { requestId: _requestId, ...rest } = body as Record<string, unknown>;
  return rest;
}
