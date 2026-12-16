import { EmailSendError, isRetryableSend } from './email-provider';
import { ResendEmailProvider, type ResendFetch } from './resend.provider';

const msg = {
  to: 'user@example.com',
  subject: 'Reset your password',
  text: 'Open https://app.example/reset-password?token=SECRET_TOKEN_VALUE',
  html: '<p><a href="https://app.example/reset-password?token=SECRET_TOKEN_VALUE">reset</a></p>',
};

const answer = (status: number, body: unknown = { id: 'email_1' }) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('ResendEmailProvider (M8 Task 11)', () => {
  it('POSTs { from, to, subject, html, text } to https://api.resend.com/emails with the bearer key', async () => {
    const fetch = jest.fn<ReturnType<ResendFetch>, Parameters<ResendFetch>>().mockResolvedValue(answer(200));
    const provider = new ResendEmailProvider('re_key_123', 'Raseed <no-reply@raseed.example>', { fetch });

    await provider.send(msg);

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://api.resend.com/emails');
    expect(init?.method).toBe('POST');
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBe('Bearer re_key_123');
    expect(headers.get('content-type')).toBe('application/json');
    expect(JSON.parse(init?.body as string)).toEqual({
      from: 'Raseed <no-reply@raseed.example>',
      to: 'user@example.com',
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
    });
  });

  it('answers the message id Resend returns (M17c C4), and null for a 2xx body without one', async () => {
    const ok = (body: unknown) => new ResendEmailProvider('re_key_123', 'no-reply@raseed.example', { fetch: jest.fn().mockResolvedValue(answer(200, body)) });
    await expect(ok({ id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' }).send(msg)).resolves.toEqual({ id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' });
    await expect(ok({}).send(msg)).resolves.toEqual({ id: null });
    await expect(ok({ id: 'x'.repeat(101) }).send(msg)).resolves.toEqual({ id: null });
    const notJson = new ResendEmailProvider('re_key_123', 'no-reply@raseed.example', { fetch: jest.fn().mockResolvedValue(new Response('ok', { status: 200 })) });
    await expect(notJson.send(msg)).resolves.toEqual({ id: null });
  });

  it('sends Idempotency-Key when the message carries one, and no such header otherwise (re-review N3)', async () => {
    const fetch = jest.fn<ReturnType<ResendFetch>, Parameters<ResendFetch>>().mockResolvedValue(answer(200));
    const provider = new ResendEmailProvider('re_key_123', 'no-reply@raseed.example', { fetch });
    await provider.send({ ...msg, idempotencyKey: 'billing-notice/n1/user@example.com/2027-03-01T08:00:00.000Z' });
    await provider.send(msg);
    expect(new Headers(fetch.mock.calls[0]![1]?.headers).get('idempotency-key')).toBe('billing-notice/n1/user@example.com/2027-03-01T08:00:00.000Z');
    expect(new Headers(fetch.mock.calls[1]![1]?.headers).get('idempotency-key')).toBeNull();
    // The key is a header, never part of the message body.
    expect(JSON.parse(fetch.mock.calls[0]![1]?.body as string)).not.toHaveProperty('idempotencyKey');
  });

  it.each([400, 401, 403, 422, 429, 500, 503])('throws on a %i answer, naming the status but never the message body', async (status) => {
    const fetch = jest.fn<ReturnType<ResendFetch>, Parameters<ResendFetch>>().mockResolvedValue(answer(status, { message: 'nope' }));
    const provider = new ResendEmailProvider('re_key_123', 'no-reply@raseed.example', { fetch });

    const error = await provider.send(msg).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error).toBeInstanceOf(Error);
    expect(error!.message).toContain(String(status));
    expect(error!.message).not.toContain('SECRET_TOKEN_VALUE');
    expect(error!.message).not.toContain('re_key_123');
  });

  it('FR-M3: a refusal carries its status and Retry-After, so a caller can retry a 429 or 5xx once', async () => {
    const at = (status: number, headers: Record<string, string> = {}) =>
      jest.fn<ReturnType<ResendFetch>, Parameters<ResendFetch>>().mockResolvedValue(new Response('{}', { status, headers }));
    const refused = (fetch: ResendFetch) => new ResendEmailProvider('re_key_123', 'no-reply@raseed.example', { fetch }).send(msg).catch((e: unknown) => e);
    const limited = await refused(at(429, { 'retry-after': '1' }));
    expect(limited).toBeInstanceOf(EmailSendError);
    expect(limited).toMatchObject({ status: 429, retryAfterMs: 1_000 });
    expect(isRetryableSend(limited)).toBe(true);
    expect(await refused(at(503))).toMatchObject({ status: 503, retryAfterMs: null });
    expect(isRetryableSend(await refused(at(503)))).toBe(true);
    expect(isRetryableSend(await refused(at(422)))).toBe(false);
    expect(await refused(at(429, { 'retry-after': 'soon' }))).toMatchObject({ status: 429, retryAfterMs: null });
    // A transport failure or a timeout is not retried: a timeout already spent its 10 s.
    const down = jest.fn<ReturnType<ResendFetch>, Parameters<ResendFetch>>().mockRejectedValue(new TypeError('fetch failed'));
    expect(isRetryableSend(await refused(down))).toBe(false);
    expect(isRetryableSend(new Error('resend: send refused (http 429)'))).toBe(false);
  });

  it('throws on a transport failure without leaking the link or the key', async () => {
    const fetch = jest.fn<ReturnType<ResendFetch>, Parameters<ResendFetch>>().mockRejectedValue(new TypeError('fetch failed'));
    const provider = new ResendEmailProvider('re_key_123', 'no-reply@raseed.example', { fetch });
    const error = await provider.send(msg).catch((e: unknown) => e as Error);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain('SECRET_TOKEN_VALUE');
    expect((error as Error).message).not.toContain('re_key_123');
  });

  it('aborts after the timeout', async () => {
    const fetch: ResendFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    const provider = new ResendEmailProvider('re_key_123', 'no-reply@raseed.example', { fetch, timeoutMs: 20 });
    await expect(provider.send(msg)).rejects.toThrow(/timeout/);
  });
});
