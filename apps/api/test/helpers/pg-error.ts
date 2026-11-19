/**
 * The SQLSTATE and text of a rejected database call, so a test can assert the exact
 * refusal (42501 permission, 23503 foreign key, 23505 unique, 23514 check) instead of
 * matching loose English. Prisma reports a raw-query failure as P2010 with the
 * SQLSTATE in `meta.code`; a model-query failure can carry it only as text inside the
 * message, so both places are read.
 */
export async function pgRejection(call: Promise<unknown>): Promise<{ code: string | undefined; message: string }> {
  try {
    await call;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const meta = (error as { meta?: { code?: unknown; message?: unknown } }).meta;
    const fromMeta = typeof meta?.code === 'string' ? meta.code : undefined;
    const fromText = /code: "([0-9A-Z]{5})"/.exec(message)?.[1] ?? /Code: `([0-9A-Z]{5})`/.exec(message)?.[1];
    const metaMessage = typeof meta?.message === 'string' ? meta.message : '';
    return { code: fromMeta ?? fromText, message: `${message}\n${metaMessage}` };
  }
  throw new Error('expected the database call to be rejected, but it succeeded');
}
