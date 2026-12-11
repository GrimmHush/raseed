import { createHash } from 'node:crypto';
import { createBreachedPasswordChecker, HibpChecker, OffChecker, type HibpFetch } from './breached-password.checker';

const PASSWORD = 'correct horse battery';
const digest = createHash('sha1').update(PASSWORD).digest('hex').toUpperCase();
const PREFIX = digest.slice(0, 5);
const SUFFIX = digest.slice(5);
const OTHER = 'A'.repeat(35);

const answer = (status: number, body: string) => new Response(body, { status });
const fetchOf = (res: () => Promise<Response>) => jest.fn<ReturnType<HibpFetch>, Parameters<HibpFetch>>().mockImplementation(res);
const checkerOf = (fetch: HibpFetch, timeoutMs?: number) => {
  const warn = jest.fn();
  return { checker: new HibpChecker({ fetch, timeoutMs, logger: { warn } }), warn };
};

describe('HibpChecker (M10 gap 10)', () => {
  it('a suffix with a count of 5 is breached', async () => {
    const { checker, warn } = checkerOf(fetchOf(async () => answer(200, `${OTHER}:2\r\n${SUFFIX}:5\r\n`)));
    await expect(checker.isBreached(PASSWORD)).resolves.toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it('a padding row (count 0) is not breached', async () => {
    const { checker } = checkerOf(fetchOf(async () => answer(200, `${OTHER}:3\r\n${SUFFIX}:0\r\n`)));
    await expect(checker.isBreached(PASSWORD)).resolves.toBe(false);
  });

  it('a suffix that is not listed is not breached, with no warn', async () => {
    const { checker, warn } = checkerOf(fetchOf(async () => answer(200, `${OTHER}:3\r\n`)));
    await expect(checker.isBreached(PASSWORD)).resolves.toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([['an empty body', ''], ['only blank lines', '\r\n  \r\n']])(
    'a 200 with %s (zero rows) answers false and warns unparsable body (final review M4)',
    async (_case, body) => {
      const { checker, warn } = checkerOf(fetchOf(async () => answer(200, body)));
      await expect(checker.isBreached(PASSWORD)).resolves.toBe(false);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith({ msg: 'breached-password check unavailable', reason: 'unparsable body' });
    },
  );

  it('sends only the 5-character prefix, with the padding and user-agent headers', async () => {
    const fetch = fetchOf(async () => answer(200, ''));
    await checkerOf(fetch).checker.isBreached(PASSWORD);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`https://api.pwnedpasswords.com/range/${PREFIX}`);
    expect(url).toMatch(/\/range\/[0-9A-F]{5}$/);
    expect(url).not.toContain(SUFFIX);
    const headers = new Headers(init?.headers);
    expect(headers.get('add-padding')).toBe('true');
    expect(headers.get('user-agent')).toBe('raseed-api');
    expect(init?.method).toBe('GET');
  });

  it('a timeout answers false within timeoutMs + 200 ms and logs the reason only', async () => {
    const fetch: HibpFetch = (_url, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    const { checker, warn } = checkerOf(fetch, 100);
    const started = Date.now();
    await expect(checker.isBreached(PASSWORD)).resolves.toBe(false);
    expect(Date.now() - started).toBeLessThan(300);
    expect(warn).toHaveBeenCalledWith({ msg: 'breached-password check unavailable', reason: 'timeout after 100 ms' });
  });

  it('a 503 answers false and logs one warn line without the password, hash or prefix', async () => {
    const { checker, warn } = checkerOf(fetchOf(async () => answer(503, 'unavailable')));
    await expect(checker.isBreached(PASSWORD)).resolves.toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith({ msg: 'breached-password check unavailable', reason: 'http 503' });
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain(PASSWORD);
    expect(logged.toUpperCase()).not.toContain(PREFIX);
  });

  it('a transport failure answers false and logs the error name only', async () => {
    const { checker, warn } = checkerOf(fetchOf(async () => Promise.reject(new TypeError(`fetch failed for ${PREFIX}`))));
    await expect(checker.isBreached(PASSWORD)).resolves.toBe(false);
    expect(warn).toHaveBeenCalledWith({ msg: 'breached-password check unavailable', reason: 'transport TypeError' });
  });

  it('an HTML body answers false and logs', async () => {
    const { checker, warn } = checkerOf(fetchOf(async () => answer(200, '<html><body>Captive portal</body></html>')));
    await expect(checker.isBreached(PASSWORD)).resolves.toBe(false);
    expect(warn).toHaveBeenCalledWith({ msg: 'breached-password check unavailable', reason: 'unparsable body' });
  });
});

describe('breached-password checker choice', () => {
  it('off never asks; hibp builds the HIBP checker', async () => {
    const logger = { warn: jest.fn() };
    await expect(new OffChecker().isBreached()).resolves.toBe(false);
    expect(createBreachedPasswordChecker('off', logger)).toBeInstanceOf(OffChecker);
    expect(createBreachedPasswordChecker('hibp', logger)).toBeInstanceOf(HibpChecker);
  });
});
