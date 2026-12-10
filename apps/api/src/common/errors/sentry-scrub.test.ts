import type { Breadcrumb, ErrorEvent } from '@sentry/node';
import { scrubEvent, scrubText } from './sentry-scrub';

function event(over: Partial<ErrorEvent> = {}): ErrorEvent {
  return { type: undefined, ...over } as ErrorEvent;
}

describe('scrubText', () => {
  it('replaces credentials in a URL, keeping scheme, host and path', () => {
    expect(scrubText('connect failed postgres://u:p@h/db now')).toBe('connect failed postgres://[redacted]@h/db now');
    expect(scrubText('postgresql://raseed_app:p@ss@db.internal:5432/raseed?x=1')).toBe(
      'postgresql://[redacted]@db.internal:5432/raseed?x=1',
    );
  });

  it('replaces email addresses', () => {
    expect(scrubText('user jane.doe+x@example.co.ke not found')).toBe('user [email] not found');
  });

  it('does not mistake the redacted URL userinfo for an email', () => {
    expect(scrubText('postgres://u:p@db.example.com/x')).toBe('postgres://[redacted]@db.example.com/x');
  });

  it('replaces Bearer tokens', () => {
    expect(scrubText('header Bearer abc.DEF-123_x~y+z/= end')).toBe('header Bearer [redacted] end');
    expect(scrubText('bearer lowercase.token')).toBe('Bearer [redacted]');
  });
});

describe('scrubEvent', () => {
  it('drops the body, cookies, query string and every header but user-agent and x-request-id', () => {
    const out = scrubEvent(
      event({
        request: {
          url: 'https://api.example.com/x?email=a@b.co',
          data: { password: 'hunter2hunter2' },
          cookies: { rt: 'secret' },
          query_string: 'email=a@b.co',
          headers: {
            authorization: 'Bearer t',
            Cookie: 'rt=secret',
            'x-device-id': 'd1',
            'User-Agent': 'jest',
            'x-request-id': 'req-1',
          },
        },
      }),
    )!;
    expect(out.request).toEqual({
      url: 'https://api.example.com/x',
      headers: { 'User-Agent': 'jest', 'x-request-id': 'req-1' },
    });
  });

  it('reduces the user to its id', () => {
    const out = scrubEvent(event({ user: { id: 'u1', email: 'a@b.co', ip_address: '1.2.3.4', username: 'x' } }))!;
    expect(out.user).toEqual({ id: 'u1' });
  });

  it('drops a user with no id', () => {
    expect(scrubEvent(event({ user: { email: 'a@b.co' } }))!.user).toBeUndefined();
  });

  it('keeps exception values and the message, scrubbed', () => {
    const out = scrubEvent(
      event({
        message: 'failed for a@b.co',
        exception: {
          values: [
            {
              type: 'Error',
              value: 'could not reach postgres://u:p@h/db with Bearer abc123',
              stacktrace: { frames: [{ function: 'f', vars: { password: 'x' }, pre_context: ['a'], context_line: 'b', post_context: ['c'] }] },
            },
          ],
        },
      }),
    )!;
    expect(out.message).toBe('failed for [email]');
    expect(out.exception!.values![0]!.value).toBe('could not reach postgres://[redacted]@h/db with Bearer [redacted]');
    expect(out.exception!.values![0]!.type).toBe('Error');
    expect(out.exception!.values![0]!.stacktrace!.frames![0]).toEqual({ function: 'f' });
  });

  it('strips the query string from a breadcrumb url and scrubs its message', () => {
    const crumb: Breadcrumb = {
      category: 'http',
      message: 'GET for a@b.co',
      data: { url: 'https://api.resend.com/emails?to=a@b.co#frag', method: 'GET', 'http.query': '?to=a@b.co' },
    };
    const out = scrubEvent(event({ breadcrumbs: [crumb] }))!;
    expect(out.breadcrumbs![0]).toEqual({
      category: 'http',
      message: 'GET for [email]',
      data: { url: 'https://api.resend.com/emails', method: 'GET' },
    });
  });

  it('drops extra data', () => {
    expect(scrubEvent(event({ extra: { body: 'x' } }))!.extra).toBeUndefined();
  });
});
