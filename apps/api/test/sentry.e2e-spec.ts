import * as Sentry from '@sentry/node';
import request from 'supertest';
import { resetEnvCache } from '../src/config/env';
import { initSentry } from '../src/instrument';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { ProbeModule } from './helpers/probe.module';

/**
 * M9 (checklist 16): what actually leaves the process for Sentry. The SDK builds the event, so this runs
 * the real SDK with a stub transport and reads the envelope it would have posted; a hand-built event
 * would only test a guess at its shape.
 */
describe('Sentry error reporting (M9)', () => {
  let ctx: TestApp;
  const sent: unknown[] = [];
  /** Error events only: the SDK also posts session aggregates and client reports. */
  const events = () => sent.flatMap((envelope) => JSON.stringify(envelope).includes('"type":"event"') ? [envelope] : []);
  const saved = process.env.SENTRY_DSN;
  const http = () => request(ctx.app.getHttpServer());

  beforeAll(async () => {
    process.env.SENTRY_DSN = 'https://abc123@o0.ingest.de.sentry.io/4500';
    resetEnvCache();
    initSentry({
      transport: () => ({
        send: async (envelope) => {
          sent.push(envelope);
          return {};
        },
        flush: async () => true,
      }),
    });
    ctx = await createTestApp([ProbeModule]);
    await resetDb(ctx);
  });
  afterAll(async () => {
    await ctx.close();
    // Sentry's state is process-global and the suites share one process: leave none behind.
    await Sentry.close(2000);
    if (saved === undefined) delete process.env.SENTRY_DSN;
    else process.env.SENTRY_DSN = saved;
    resetEnvCache();
  });
  beforeEach(() => {
    sent.length = 0;
  });

  it('reports a 500 with the request id and nothing the caller sent', async () => {
    const res = await http()
      .post('/__probe/boom?email=nobody@example.com&token=query-secret')
      .set('authorization', 'Bearer secret-token')
      .set('cookie', 'rt=cookie-secret')
      .set('x-device-id', 'device-secret')
      .set('user-agent', 'ua-secret/1.0 (Pixel 7)')
      .send({ password: 'hunter2hunter2' });
    expect(res.status).toBe(500);
    await Sentry.flush(2000);

    const wire = JSON.stringify(sent);
    expect(events()).toHaveLength(1);
    expect(wire).toContain(res.headers['x-request-id'] as string);
    expect(wire).toContain('probe: deliberate 500');
    // The `ua-secret` assertion below cannot discriminate on its own: this e2e's transport may drop the user-agent
    // header whether or not the scrub works. The test that does is src/common/errors/sentry-scrub.test.ts (l.43).
    for (const secret of ['hunter2hunter2', 'secret-token', 'cookie-secret', 'device-secret', 'ua-secret', 'query-secret', 'nobody@example.com']) {
      expect(wire).not.toContain(secret);
    }
  });

  it('scrubs a connection string out of the error message', async () => {
    const res = await http().post('/__probe/boom-with-secret');
    expect(res.status).toBe(500);
    await Sentry.flush(2000);
    const wire = JSON.stringify(sent);
    expect(wire).toContain('postgres://[redacted]@host/db');
    expect(wire).not.toContain(':pw@');
    expect(wire).not.toContain('raseed_app');
  });

  it('reduces a Prisma error to its class name: no name or phone reaches the envelope', async () => {
    const res = await http().post('/__probe/boom-prisma');
    expect(res.status).toBe(500);
    await Sentry.flush(2000);
    const wire = JSON.stringify(sent);
    expect(events()).toHaveLength(1);
    expect(wire).toContain('PrismaClientValidationError');
    for (const secret of ['Wanjiru', 'Kamau', '254712345678']) expect(wire).not.toContain(secret);
  });

  it('does not report a client error', async () => {
    await http().post('/auth/login').send({}).expect(422);
    await Sentry.flush(2000);
    expect(events()).toHaveLength(0);
  });
});
