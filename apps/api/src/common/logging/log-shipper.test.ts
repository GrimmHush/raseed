import { Writable } from 'node:stream';
import pinoHttp from 'pino-http';
import { LogShipper, logShipperFromEnv, resetLogShipperForTests, type LogShipperOptions } from './log-shipper';
import { buildPinoHttpOptions } from './pino-options';

const URL_ = 'https://in.logs.example.test';
const TOKEN = 'secret-token-xyz';

type FetchArgs = [string, RequestInit];
const ok = () => ({ ok: true, status: 202 }) as unknown as Response;
const status = (code: number) => ({ ok: false, status: code }) as unknown as Response;

/** A JSON log line as pino writes it (newline-terminated). */
const line = (msg: string, extra: Record<string, unknown> = {}) => `${JSON.stringify({ level: 'info', time: 1_766_000_000_123, msg, ...extra })}\n`;

/** Lets pending promise callbacks run (real timers only). */
const settle = () => new Promise<void>((r) => setImmediate(r));

function shipper(fetchFn: (...args: FetchArgs) => Promise<Response>, opts: Partial<LogShipperOptions> = {}) {
  const fetchMock = jest.fn(fetchFn);
  const warn = jest.fn<void, [string]>();
  // A long interval: the tests drive sending through flush()/close() and the batch caps, not the timer.
  const s = new LogShipper({ url: URL_, token: TOKEN, fetch: fetchMock as unknown as typeof fetch, warn, flushIntervalMs: 3_600_000, ...opts });
  return { s, fetchMock, warn, bodyOf: (i: number) => JSON.parse(String(fetchMock.mock.calls[i]![1].body)) as Array<Record<string, unknown>> };
}

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('LogShipper (M20, D-188)', () => {
  it('posts a JSON array with the bearer token and dt from time', async () => {
    const { s, fetchMock, bodyOf } = shipper(async () => ok());
    s.write(line('a'));
    s.write(line('b', { message: 'own text', companyId: 'c-1' }));
    await s.flush();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(URL_);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' });
    expect(bodyOf(0)).toEqual([
      { level: 'info', time: 1_766_000_000_123, msg: 'a', dt: 1_766_000_000_123, message: 'a' },
      { level: 'info', time: 1_766_000_000_123, msg: 'b', message: 'own text', companyId: 'c-1', dt: 1_766_000_000_123 },
    ]);
    expect(s.stats()).toEqual({ sent: 2, dropped: 0, failedBatches: 0 });
  });

  it('a line that is not JSON is dropped and counted, not sent', async () => {
    const { s, fetchMock } = shipper(async () => ok());
    s.write('oops\n');
    // JSON, but not an object: never sent either, and never a throw into pino.
    s.write('null\n');
    s.write('42\n');
    s.write('[1,2]\n');
    await s.flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(s.stats().dropped).toBe(4);
  });

  it('splits a burst into capped batches, one in flight', async () => {
    const release: Array<() => void> = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const { s, bodyOf, fetchMock } = shipper(
      () =>
        new Promise<Response>((resolve) => {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          release.push(() => {
            inFlight -= 1;
            resolve(ok());
          });
        }),
      { maxBatchLines: 3 },
    );
    for (let i = 0; i < 7; i++) s.write(line(`m${i}`));
    let done = false;
    const flushed = s.flush().then(() => (done = true));
    for (let round = 0; round < 20 && !done; round++) {
      await settle();
      expect(release.length).toBeLessThanOrEqual(1);
      release.shift()?.();
    }
    await flushed;
    expect(maxInFlight).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect([0, 1, 2].map((i) => bodyOf(i).length)).toEqual([3, 3, 1]);
    expect([0, 1, 2].flatMap((i) => bodyOf(i).map((x) => x.msg))).toEqual(['m0', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6']);
  });

  it('splits by bytes: a cap smaller than two lines sends one item per batch', async () => {
    const one = JSON.stringify({ level: 'info', time: 1_766_000_000_123, msg: 'm0', dt: 1_766_000_000_123, message: 'm0' });
    const { s, fetchMock, bodyOf } = shipper(async () => ok(), { maxBatchBytes: Buffer.byteLength(one) * 2 });
    for (let i = 0; i < 3; i++) s.write(line(`m${i}`));
    await s.flush();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect([0, 1, 2].map((i) => bodyOf(i).length)).toEqual([1, 1, 1]);
  });

  it('bounded queue drops oldest', async () => {
    const release: Array<() => void> = [];
    const one = JSON.stringify({ level: 'info', time: 1_766_000_000_123, msg: 'n00', dt: 1_766_000_000_123, message: 'n00' });
    const { s, bodyOf, fetchMock } = shipper(
      () => new Promise<Response>((resolve) => release.push(() => resolve(ok()))),
      { maxBatchLines: 1, maxQueueBytes: Buffer.byteLength(one) * 3 + 10 },
    );
    s.write(line('n00')); // sent at once (a full batch of one) and held in flight
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (let i = 1; i <= 10; i++) s.write(line(`n${String(i).padStart(2, '0')}`));
    expect(s.stats().dropped).toBe(7);

    let done = false;
    const flushed = s.flush().then(() => (done = true));
    for (let round = 0; round < 20 && !done; round++) {
      await settle();
      release.shift()?.();
    }
    await flushed;
    const sent = fetchMock.mock.calls.map((_c, i) => bodyOf(i).map((x) => x.msg)).flat();
    expect(sent).toEqual(['n00', 'n08', 'n09', 'n10']);
  });

  it('a failed batch is dropped and warned once per window', async () => {
    let clock = 1_000_000;
    const answers: Array<() => Promise<Response>> = [
      async () => status(403),
      async () => status(500),
      async () => {
        throw new TypeError('fetch failed');
      },
      async () => status(500),
    ];
    const { s, fetchMock, warn } = shipper(() => answers.shift()!(), { now: () => clock });
    for (const msg of ['secret line one', 'secret line two', 'secret line three']) {
      s.write(line(msg));
      await s.flush();
      clock += 1_000;
    }
    expect(fetchMock).toHaveBeenCalledTimes(3); // no retry
    expect(s.stats()).toEqual({ sent: 0, dropped: 3, failedBatches: 3 });
    expect(warn).toHaveBeenCalledTimes(1);
    const first = warn.mock.calls[0]![0];
    expect(JSON.parse(first)).toMatchObject({ level: 'warn', msg: 'log shipping failing', failures: { '403': 1 }, dropped: 1 });
    for (const text of [first]) {
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain('secret line');
    }

    clock += 60_000;
    s.write(line('secret line four'));
    await s.flush();
    expect(warn).toHaveBeenCalledTimes(2);
    const second = warn.mock.calls[1]![0];
    expect(JSON.parse(second)).toMatchObject({ msg: 'log shipping failing', failures: { '500': 2, network: 1 }, dropped: 4, failedBatches: 4 });
    expect(second).not.toContain(TOKEN);
    expect(second).not.toContain('secret line');
    expect(second).not.toContain('fetch failed');
  });

  it('a hung request is aborted at timeoutMs', async () => {
    jest.useFakeTimers();
    let signal: AbortSignal | undefined;
    const { s, warn } = shipper((_url, init) => {
      signal = init.signal ?? undefined;
      // Settles only through its signal, as Node's fetch does.
      return new Promise<Response>((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    });
    s.write(line('x'));
    const flushed = s.flush();
    await jest.advanceTimersByTimeAsync(4_999);
    expect(s.stats().failedBatches).toBe(0);
    await jest.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);
    expect(s.stats()).toEqual({ sent: 0, dropped: 1, failedBatches: 1 });
    expect(JSON.parse(warn.mock.calls[0]![0]).failures).toEqual({ timeout: 1 });
    await flushed;
  });

  it('close() sends the queue and gives up at its deadline', async () => {
    const working = shipper(async () => ok());
    for (let i = 0; i < 5; i++) working.s.write(line(`c${i}`));
    await working.s.close(2_000);
    expect(working.s.stats().sent).toBe(5);

    jest.useFakeTimers();
    const hung = shipper(() => new Promise<Response>(() => undefined)); // ignores its signal: only the deadline ends close()
    hung.s.write(line('h0'));
    let closed = false;
    void hung.s.close(2_000).then(() => (closed = true));
    await jest.advanceTimersByTimeAsync(1_999);
    expect(closed).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(closed).toBe(true);
    expect(hung.fetchMock.mock.calls[0]![1].signal?.aborted).toBe(true);

    hung.s.write(line('after close'));
    await hung.s.flush();
    await jest.advanceTimersByTimeAsync(10_000);
    expect(hung.fetchMock).toHaveBeenCalledTimes(1);
  });

  it('warnings go to the warn sink, never to write()', async () => {
    const { s, warn } = shipper(async () => status(500));
    s.write(line('x'));
    const write = jest.spyOn(s, 'write');
    await s.flush();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
  });

  it('no loop: wired into the real logger, a failing shipper warns on stderr and never re-enters write()', async () => {
    const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const stdout: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _enc, cb) {
        stdout.push(...chunk.toString().split('\n').filter(Boolean));
        cb();
      },
    });
    // The default warn sink, as in production; the logger is the one pino-http builds from buildPinoHttpOptions.
    const s = new LogShipper({ url: URL_, token: TOKEN, fetch: (async () => status(403)) as unknown as typeof fetch, flushIntervalMs: 3_600_000 });
    const write = jest.spyOn(s, 'write');
    const logger = pinoHttp(buildPinoHttpOptions({ NODE_ENV: 'production', LOG_LEVEL: 'info' }, sink, s).pinoHttp as never).logger;

    logger.info('the only line');
    await s.flush();
    await s.flush(); // a re-entered warning would be queued by now; a second flush would send it

    expect(write).toHaveBeenCalledTimes(1);
    expect(String(write.mock.calls[0]![0])).toContain('the only line');
    expect(stderr).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(stderr.mock.calls[0]![0]))).toMatchObject({ msg: 'log shipping failing', failures: { '403': 1 } });
    expect(stdout).toHaveLength(1); // the warning never reached the logger's stdout either
    expect(s.stats()).toEqual({ sent: 0, dropped: 1, failedBatches: 1 });
  });

  it('the default warn sink is stderr, one JSON line, and still not write()', async () => {
    const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const s = new LogShipper({ url: URL_, token: TOKEN, fetch: (async () => status(403)) as unknown as typeof fetch, flushIntervalMs: 3_600_000 });
    s.write(line('x'));
    const write = jest.spyOn(s, 'write');
    await s.flush();
    expect(write).not.toHaveBeenCalled();
    expect(stderr).toHaveBeenCalledTimes(1);
    const text = String(stderr.mock.calls[0]![0]);
    expect(text.endsWith('\n')).toBe(true);
    expect(JSON.parse(text)).toMatchObject({ level: 'warn', msg: 'log shipping failing' });
  });

  it('the memory bound: a line sent or dropped is released at once, so only the queued lines stay reachable', async () => {
    const one = JSON.stringify({ level: 'info', time: 1_766_000_000_123, msg: 'n00', dt: 1_766_000_000_123, message: 'n00' });
    const { s } = shipper(() => new Promise<Response>(() => undefined), { maxBatchLines: 1, maxQueueBytes: Buffer.byteLength(one) * 3 + 10 });
    s.write(line('n00')); // taken into the batch in flight
    for (let i = 1; i <= 10; i++) s.write(line(`n${String(i).padStart(2, '0')}`)); // 7 dropped, 3 queued
    const items = (s as unknown as { items: unknown[] }).items;
    expect(s.stats().dropped).toBe(7);
    expect(items.filter((x) => x !== undefined)).toHaveLength(3);
  });

  it('no timer keeps the process alive: the interval, the per-request timeout and the shutdown deadline', async () => {
    const created: Array<{ ms: number | undefined; timer: NodeJS.Timeout }> = [];
    const realInterval = global.setInterval;
    const realTimeout = global.setTimeout;
    jest.spyOn(global, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
      const timer = realInterval(fn, ms);
      created.push({ ms, timer });
      return timer;
    }) as typeof setInterval);
    jest.spyOn(global, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
      const timer = realTimeout(fn, ms);
      created.push({ ms, timer });
      return timer;
    }) as typeof setTimeout);
    const s = new LogShipper({
      url: URL_,
      token: TOKEN,
      fetch: (async () => ok()) as unknown as typeof fetch,
      warn: () => undefined,
      flushIntervalMs: 3_600_001,
      timeoutMs: 4_321,
    });
    s.write(line('x'));
    await s.flush(); // arms the per-request timeout
    await s.close(1_234); // arms the shutdown deadline
    const byMs = (ms: number) => created.filter((c) => c.ms === ms).map((c) => c.timer);
    expect(byMs(3_600_001)).toHaveLength(1);
    expect(byMs(4_321)).toHaveLength(1);
    expect(byMs(1_234)).toHaveLength(1);
    for (const t of [...byMs(3_600_001), ...byMs(4_321), ...byMs(1_234)]) expect(t.hasRef()).toBe(false);
  });
});

describe('logShipperFromEnv', () => {
  afterEach(() => resetLogShipperForTests());

  it('is null when the two variables are unset', () => {
    expect(logShipperFromEnv({ BETTERSTACK_LOGS_URL: undefined, BETTERSTACK_LOGS_TOKEN: undefined })).toBeNull();
  });

  it('is one instance per process when set', async () => {
    const env = { BETTERSTACK_LOGS_URL: URL_, BETTERSTACK_LOGS_TOKEN: TOKEN };
    const a = logShipperFromEnv(env);
    expect(a).toBeInstanceOf(LogShipper);
    expect(logShipperFromEnv(env)).toBe(a);
    await a!.close(0);
  });
});
