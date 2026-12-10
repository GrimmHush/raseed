/**
 * A Prisma error's message prints the whole call, argument values included (a validation error shows
 * `data: { name: "...", phone: "..." }`), and pattern scrubbing cannot recognise a name. So for any
 * `PrismaClient*Error` the message is replaced by the class name, the error code and the names of the
 * fields involved (`meta.target`); the stack frames are kept. One function for the log line and the
 * error reporter, so neither can drift (M9).
 */
const PRISMA_CLIENT_ERROR = /^PrismaClient\w*Error$/;

function classNameOf(err: object): string {
  const named = (err as { name?: unknown }).name;
  if (typeof named === 'string' && PRISMA_CLIENT_ERROR.test(named)) return named;
  const ctor = (err as { constructor?: { name?: unknown } }).constructor?.name;
  return typeof ctor === 'string' ? ctor : '';
}

function targetNames(meta: unknown): string | undefined {
  const target = (meta as { target?: unknown } | undefined)?.target;
  if (typeof target === 'string') return target;
  if (Array.isArray(target) && target.every((t) => typeof t === 'string')) return target.join(',');
  return undefined;
}

export function toSafeError(err: unknown): unknown {
  if (typeof err !== 'object' || err === null) return err;
  const name = classNameOf(err);
  if (!PRISMA_CLIENT_ERROR.test(name)) return err;

  const { code, meta, stack } = err as { code?: unknown; meta?: unknown; stack?: unknown };
  const parts = [name];
  if (typeof code === 'string') parts.push(`code=${code}`);
  const target = targetNames(meta);
  if (target) parts.push(`target=${target}`);
  const message = parts.join(' ');

  const safe = new Error(message);
  safe.name = name;
  // Keep the frames; the text before the first "    at" is the original header and message.
  const frames = typeof stack === 'string' ? stack.slice(stack.search(/\n\s+at /)) : '';
  safe.stack = frames.startsWith('\n') ? `${name}: ${message}${frames}` : `${name}: ${message}`;
  return safe;
}

/**
 * The trace string for Nest's `logger.error(message, trace)`: the stack of `toSafeError(err)` (so a
 * Prisma error is its class, code and target fields plus the frames), the message when there is no
 * stack, `String(err)` for a non-error. nestjs-pino turns a string trace with frames into `err`; an Error
 * object in that position would be dropped, which is why this returns a string.
 */
export function safeTrace(err: unknown): string {
  const safe = toSafeError(err);
  return safe instanceof Error ? (safe.stack ?? safe.message) : String(safe);
}
