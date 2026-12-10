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
