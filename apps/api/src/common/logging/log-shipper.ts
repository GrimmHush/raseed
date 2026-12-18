import type { Env } from '../../config/env';

/**
 * M20 (checklist 16 line 16, D-188): a copy of every API log line to Better Stack Logs over HTTPS.
 *
 * It sits beside stdout in a `pino.multistream` (`buildPinoHttpOptions`). Stdout stays the record, on Railway's own log
 * view; this sink is best-effort and must never hurt a request. So:
 * - `write` parses, queues and returns; it never awaits and never throws into pino;
 * - the queue is bounded in bytes, and when full the OLDEST line is dropped (and counted);
 * - one request is in flight at a time, each capped in lines and bytes, each aborted at `timeoutMs`;
 * - a failed batch (any non-2xx, a network error, a timeout) is dropped, never retried: a retry would grow memory for as
 *   long as Better Stack is down, and stdout already holds every line;
 * - failures are reported on stderr, at most one line per `warnEveryMs`, with counts only (never the token, a body or a
 *   log line), and never through pino: a warning written to pino would be shipped, fail, and warn again;
 * - every timer is `unref`'d: the shipper never keeps the process alive. `close` sends what is queued, within a deadline.
 *
 * Better Stack's HTTP ingest (read 2026-12-18): POST a JSON array, `Authorization: Bearer <source token>`, timestamp in
 * `dt` (Unix ms), the text in `message`; 202 means accepted; 10 MiB per request.
 */
export interface LogShipperOptions {
  url: string;
  token: string;
  fetch?: typeof fetch;
  /** Where the shipper reports its own failures. Default: one line on stderr. Never pino. */
  warn?: (line: string) => void;
  maxBatchLines?: number;
  maxBatchBytes?: number;
  maxQueueBytes?: number;
  flushIntervalMs?: number;
  timeoutMs?: number;
  warnEveryMs?: number;
  now?: () => number;
}

interface Item {
  json: string;
  bytes: number;
}

const stderrWarn = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class LogShipper {
  private readonly url: string;
  private readonly token: string;
  private readonly fetchFn: typeof fetch;
  private readonly warn: (line: string) => void;
  private readonly maxBatchLines: number;
  private readonly maxBatchBytes: number;
  private readonly maxQueueBytes: number;
  private readonly timeoutMs: number;
  private readonly warnEveryMs: number;
  private readonly now: () => number;
  private readonly interval: NodeJS.Timeout;

  /**
   * The queue is `items[head..]`; a shift is O(1). A consumed slot is set to `undefined` at once, so its line is
   * released and `queueBytes` is the whole memory the queue holds (8 MB at most); the empty prefix is compacted away
   * now and then.
   */
  private items: Array<Item | undefined> = [];
  private head = 0;
  private queueBytes = 0;

  private inFlight: Promise<void> | null = null;
  private inFlightAbort: AbortController | null = null;
  /** Set by `close`: later writes are ignored. */
  private closing = false;
  /** Set when `close` gives up or finishes: nothing more is sent. */
  private stopped = false;

  private sent = 0;
  private dropped = 0;
  private failedBatches = 0;
  /** Failures since the last warning, by HTTP status, `network` or `timeout`; and lines dropped because the queue was full. */
  private failures: Record<string, number> = {};
  private queueFull = 0;
  private lastWarnAt: number | undefined;

  constructor(opts: LogShipperOptions) {
    this.url = opts.url;
    this.token = opts.token;
    this.fetchFn = opts.fetch ?? ((url, init) => globalThis.fetch(url, init));
    this.warn = opts.warn ?? stderrWarn;
    this.maxBatchLines = opts.maxBatchLines ?? 500;
    this.maxBatchBytes = opts.maxBatchBytes ?? 1_000_000;
    this.maxQueueBytes = opts.maxQueueBytes ?? 8_000_000;
    this.timeoutMs = opts.timeoutMs ?? 5_000;
    this.warnEveryMs = opts.warnEveryMs ?? 60_000;
    this.now = opts.now ?? Date.now;
    this.interval = setInterval(() => this.kick(), opts.flushIntervalMs ?? 1_000);
    this.interval.unref();
  }

  /** pino's `DestinationStream`: one or more newline-terminated JSON lines. Never throws, never blocks. */
  write(chunk: string): void {
    if (this.closing) return;
    try {
      for (const raw of chunk.split('\n')) {
        if (raw.trim() !== '') this.enqueue(raw);
      }
      if (this.size() >= this.maxBatchLines || this.queueBytes >= this.maxBatchBytes) this.kick();
    } catch {
      // A logging sink must never throw into the caller.
    }
  }

  /** Sends everything queued, one batch at a time. Resolves when the queue is empty and nothing is in flight. */
  async flush(): Promise<void> {
    while (!this.stopped && (this.inFlight !== null || this.size() > 0)) {
      this.kick();
      if (this.inFlight) await this.inFlight;
    }
  }

  /**
   * On shutdown: stops accepting lines, sends what is queued, and gives up at `deadlineMs` (aborting the request in
   * flight and dropping the rest), so a dead endpoint cannot hold up the exit.
   */
  async close(deadlineMs: number): Promise<void> {
    this.closing = true;
    clearInterval(this.interval);
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, deadlineMs);
      timer.unref();
    });
    try {
      await Promise.race([this.flush(), deadline]);
    } finally {
      clearTimeout(timer);
      this.stopped = true;
      this.inFlightAbort?.abort();
      this.dropped += this.size();
      this.items = [];
      this.head = 0;
      this.queueBytes = 0;
    }
  }

  stats(): { sent: number; dropped: number; failedBatches: number } {
    return { sent: this.sent, dropped: this.dropped, failedBatches: this.failedBatches };
  }

  private size(): number {
    return this.items.length - this.head;
  }

  private enqueue(raw: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = undefined;
    }
    if (!isRecord(parsed)) {
      this.dropped += 1;
      return;
    }
    const item: Record<string, unknown> = { ...parsed, dt: typeof parsed.time === 'number' ? parsed.time : this.now() };
    if (item.message === undefined && parsed.msg !== undefined) item.message = parsed.msg;
    const json = JSON.stringify(item);
    const bytes = Buffer.byteLength(json);
    if (bytes > this.maxQueueBytes) {
      this.dropped += 1;
      this.queueFull += 1;
      return;
    }
    this.items.push({ json, bytes });
    this.queueBytes += bytes;
    // Drop the oldest until the queue fits again.
    while (this.queueBytes > this.maxQueueBytes) {
      const oldest = this.items[this.head]!;
      this.items[this.head] = undefined;
      this.head += 1;
      this.queueBytes -= oldest.bytes;
      this.dropped += 1;
      this.queueFull += 1;
    }
    this.compact();
    if (this.queueFull > 0) this.maybeWarn();
  }

  private compact(): void {
    if (this.head > 1_024 && this.head * 2 > this.items.length) {
      this.items = this.items.slice(this.head);
      this.head = 0;
    }
  }

  /** Starts one batch if none is in flight. */
  private kick(): void {
    if (this.stopped || this.inFlight !== null || this.size() === 0) return;
    const batch: string[] = [];
    let bytes = 2; // the brackets
    while (this.size() > 0 && batch.length < this.maxBatchLines) {
      const next = this.items[this.head]!;
      const added = next.bytes + (batch.length > 0 ? 1 : 0);
      // A batch always takes its first line, even one larger than the cap (it is below maxQueueBytes).
      if (batch.length > 0 && bytes + added > this.maxBatchBytes) break;
      batch.push(next.json);
      bytes += added;
      this.items[this.head] = undefined;
      this.head += 1;
      this.queueBytes -= next.bytes;
    }
    this.compact();
    const sending = this.send(`[${batch.join(',')}]`, batch.length);
    this.inFlight = sending;
    void sending.finally(() => {
      if (this.inFlight === sending) this.inFlight = null;
      // A burst: the next full batch goes at once; a partial one waits for the timer or a flush.
      if (this.size() >= this.maxBatchLines || this.queueBytes >= this.maxBatchBytes) this.kick();
    });
  }

  private async send(body: string, lines: number): Promise<void> {
    const abort = new AbortController();
    this.inFlightAbort = abort;
    const timer = setTimeout(() => abort.abort(), this.timeoutMs);
    timer.unref();
    try {
      const res = await this.fetchFn(this.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body,
        signal: abort.signal,
      });
      // The body is never read: release the connection.
      res.body?.cancel().catch(() => undefined);
      if (res.ok) this.sent += lines;
      else this.fail(String(res.status), lines);
    } catch {
      // Never the error's message: it is not ours to print, and it may quote the URL.
      this.fail(abort.signal.aborted ? 'timeout' : 'network', lines);
    } finally {
      clearTimeout(timer);
      if (this.inFlightAbort === abort) this.inFlightAbort = null;
    }
  }

  private fail(kind: string, lines: number): void {
    this.failedBatches += 1;
    this.dropped += lines;
    this.failures[kind] = (this.failures[kind] ?? 0) + 1;
    this.maybeWarn();
  }

  /** At most one stderr line per `warnEveryMs`; the counts since the last one carry over into the next. */
  private maybeWarn(): void {
    const t = this.now();
    if (this.lastWarnAt !== undefined && t - this.lastWarnAt < this.warnEveryMs) return;
    this.lastWarnAt = t;
    const line = JSON.stringify({
      level: 'warn',
      time: t,
      msg: 'log shipping failing',
      failures: this.failures,
      queueFull: this.queueFull,
      sent: this.sent,
      dropped: this.dropped,
      failedBatches: this.failedBatches,
    });
    this.failures = {};
    this.queueFull = 0;
    try {
      this.warn(line);
    } catch {
      // stderr closed: nothing more to do.
    }
  }
}

let memo: LogShipper | undefined;

/**
 * The process's one shipper, shared by the logger factory (`app.module.ts`) and the shutdown flush (`main.ts`); null when
 * the two variables are unset (env.ts refuses one without the other).
 */
export function logShipperFromEnv(env: Pick<Env, 'BETTERSTACK_LOGS_URL' | 'BETTERSTACK_LOGS_TOKEN'>): LogShipper | null {
  if (!env.BETTERSTACK_LOGS_URL || !env.BETTERSTACK_LOGS_TOKEN) return null;
  memo ??= new LogShipper({ url: env.BETTERSTACK_LOGS_URL, token: env.BETTERSTACK_LOGS_TOKEN });
  return memo;
}

/** Test-only. */
export function resetLogShipperForTests(): void {
  memo = undefined;
}
