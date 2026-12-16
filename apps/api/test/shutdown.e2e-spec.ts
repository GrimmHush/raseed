import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Controller, Get, Module } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { Public } from '../src/auth/decorators/public.decorator';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, type TestApp } from './helpers/app';

/** The latch the route waits on: `entered` resolves once its transaction holds a connection; `release` lets it finish. */
const latch = (() => {
  let entered!: () => void;
  let release!: () => void;
  return {
    entered: new Promise<void>((r) => (entered = r)),
    released: new Promise<void>((r) => (release = r)),
    enter: () => entered(),
    release: () => release(),
  };
})();

/**
 * Test-only: registered by this file through createTestApp(extraImports), never by AppModule, so it cannot ship.
 * A request in flight at shutdown, holding an interactive transaction (what a movement save or a `/jobs` company does),
 * that reads the database once before the latch and once after it.
 */
@Controller('__shutdown')
class LatchedController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get('latched')
  async latched(): Promise<{ one: number }> {
    return this.prisma.raw.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1`;
        latch.enter();
        await latch.released;
        const rows = await tx.$queryRaw<{ one: number }[]>`SELECT 1::int AS one`;
        return { one: rows[0]!.one };
      },
      { timeout: 20_000 },
    );
  }
}

@Module({ controllers: [LatchedController] })
class LatchedModule {}

/** One GET on a fresh connection (no keep-alive), so the answer is all that holds the socket open. */
function get(port: number, path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path, agent: false }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
  });
}

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(check: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await tick(20);
  }
  return check();
}

/**
 * M16 Task 9 (audit-16 L38, Ruling M16-j). On a deploy the old instance gets SIGTERM and Nest runs `app.close()`:
 * the HTTP server must stop accepting and let the requests in flight finish BEFORE the database pools close. Nest
 * 10.4 runs `onModuleDestroy` before it closes the server and `onApplicationShutdown` after, so the pools close in
 * the latter.
 */
describe('graceful shutdown: in-flight requests finish before the pools close (M16-j)', () => {
  let ctx: TestApp;
  /** Connections of the app roles that were open before this app was built (an earlier suite's, in a full run). */
  let earlier: Set<number>;

  const appRolePids = async (client: PrismaClient): Promise<Set<number>> => {
    const rows = await client.$queryRaw<{ pid: number }[]>`
      SELECT pid FROM pg_stat_activity
      WHERE datname = current_database() AND usename IN ('raseed_app', 'raseed_auth', 'raseed_platform')`;
    return new Set(rows.map((r) => r.pid));
  };

  let appClosed = false;
  beforeAll(async () => {
    const admin = new PrismaClient({ datasourceUrl: process.env.ADMIN_DATABASE_URL });
    try {
      earlier = await appRolePids(admin);
    } finally {
      await admin.$disconnect();
    }
    ctx = await createTestApp([LatchedModule]);
  });
  afterAll(async () => {
    // An early failure must not leave the latch held (a request in flight would hang close()) or the app's pools open.
    latch.release();
    if (!appClosed) await ctx.app.close().catch(() => undefined);
    await ctx.owner.$disconnect();
  });

  it('answers a request in flight at close() with its database read, refuses a new connection, then closes every pool', async () => {
    const { app, owner } = ctx;
    await app.listen(0, '127.0.0.1');
    const server = app.getHttpServer() as http.Server;
    const { port } = server.address() as AddressInfo;

    const inFlight = get(port, '/__shutdown/latched');
    await latch.entered;
    // This app's connections: its three pools (opened at init by the boot checks) and the request's transaction.
    // Checked after the close, so a failure here cannot leave the latch held and the app's pools open for later suites.
    const own = [...(await appRolePids(owner))].filter((pid) => !earlier.has(pid));

    appClosed = true;
    const closing = app.close();
    // The server stops listening as close() begins. Under the old order it closed the pools first; if that ever waits on
    // the open transaction, the latch is released anyway after the bound, and the assertions below say what went wrong.
    const stoppedListening = await until(() => !server.listening, 2_000);
    const refused = stoppedListening ? await get(port, '/health').then(() => 'answered', (e: NodeJS.ErrnoException) => e.code) : 'still listening';
    latch.release();

    const answer = await inFlight;
    await closing;

    expect(own.length).toBeGreaterThanOrEqual(3);
    expect({ stoppedListening, refused }).toEqual({ stoppedListening: true, refused: 'ECONNREFUSED' });
    expect(answer).toEqual({ status: 200, body: JSON.stringify({ one: 1 }) });
    // Every pool the app held is closed once close() resolves. A pool closed early and reopened by the request's lazy
    // reconnect would leave a connection of the app here.
    const leftOpen = async () => {
      const now = await appRolePids(owner);
      return [...now].filter((pid) => !earlier.has(pid));
    };
    await until(async () => (await leftOpen()).length === 0, 2_000);
    expect(await leftOpen()).toEqual([]);
  });
});
