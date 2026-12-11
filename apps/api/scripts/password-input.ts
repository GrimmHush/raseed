/**
 * M11 Task 7 (Ruling M11-j): where a platform script's password comes from. `--password-stdin` reads one line from
 * stdin (the way `docker login --password-stdin` does), which keeps the password out of argv and out of the
 * process environment of a remote shell; PLATFORM_ADMIN_PASSWORD stays as the fallback. Naming both is an error,
 * not a silent pick. The value is never echoed and never put in an error message.
 */

/** The part of `process.stdin` this needs, so a test can hand in a stream. */
export interface PasswordStdin extends NodeJS.ReadableStream {
  isTTY?: boolean;
}

/**
 * The first line of `stream`, without its line ending (LF or CRLF). Reads to the first newline or to the end of the
 * input. Throws on a terminal (nothing was piped, and typing it would echo) and on an empty line.
 */
export async function readPasswordLine(stream: PasswordStdin): Promise<string> {
  if (stream.isTTY) throw new Error('--password-stdin needs the password piped in (stdin is a terminal); e.g. printf \'%s\\n\' "$PW" | …');
  const chunks: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    const onData = (chunk: Buffer | string): void => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      chunks.push(buf);
      if (buf.includes(0x0a)) done();
    };
    const onEnd = (): void => done();
    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };
    const cleanup = (): void => {
      stream.removeListener('data', onData);
      stream.removeListener('end', onEnd);
      stream.removeListener('error', onError);
      stream.pause();
    };
    const done = (): void => {
      cleanup();
      resolve();
    };
    stream.on('data', onData);
    stream.on('end', onEnd);
    stream.on('error', onError);
  });
  const line = Buffer.concat(chunks).toString('utf8').split('\n')[0]!.replace(/\r$/, '');
  if (line === '') throw new Error('--password-stdin: the password read from stdin is empty');
  return line;
}

/**
 * The password for this run: from stdin with `passwordStdin`, else from `envValue` (empty counts as unset, so
 * `PLATFORM_ADMIN_PASSWORD= …` cannot be mistaken for a password), else `undefined`.
 */
export async function resolvePassword(opts: { passwordStdin: boolean; envValue: string | undefined; stdin: PasswordStdin }): Promise<string | undefined> {
  const fromEnv = opts.envValue || undefined;
  if (opts.passwordStdin) {
    if (fromEnv !== undefined) throw new Error('give the password once: either --password-stdin or PLATFORM_ADMIN_PASSWORD, not both');
    return readPasswordLine(opts.stdin);
  }
  return fromEnv;
}
