import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { TestApp } from './app';

export interface Tenant {
  slug: string;
  companyId: string;
  userId: string;
  token: string;
  /** `raseed_rt=<value>`, ready for a Cookie header. */
  refreshCookie: string;
  email: string;
  deviceId: string;
  /** Seeded second user in the same company, with a globally unique email. */
  colleagueId: string;
  colleagueEmail: string;
  projectId: string;
}

/**
 * Signs up a company and logs it in. Then gives it data beyond the signup
 * defaults (a project and a colleague user), via the admin client, so the
 * other tenant has real rows that a leak could expose. A probe that returns
 * nothing proves isolation only if the thing it did not return existed.
 */
export async function makeTenant(app: INestApplication, ctx: TestApp, slug: string): Promise<Tenant> {
  const email = `${slug}@example.com`;
  const password = 'correct horse battery';
  const deviceId = `device-${slug}`;

  const signup = await request(app.getHttpServer())
    .post('/auth/signup')
    .send({ companyName: `Company ${slug}`, name: `User ${slug}`, email, password, locale: 'en' })
    .expect(201);

  const login = await request(app.getHttpServer())
    .post('/auth/login')
    .send({ identifier: email, password, deviceId })
    .expect(200);

  const setCookie = login.headers['set-cookie'] as unknown as string[];
  const refreshCookie = setCookie.find((c) => c.startsWith('raseed_rt='))!.split(';')[0]!;
  const companyId: string = signup.body.company.id;

  const project = await ctx.owner.project.create({ data: { companyId, name: `Site ${slug}` } });
  const colleagueEmail = `colleague-${slug}@example.com`;
  const colleague = await ctx.owner.user.create({
    data: {
      companyId,
      homeProjectId: project.id,
      role: 'STOREKEEPER',
      name: `Colleague ${slug}`,
      email: colleagueEmail,
      passwordHash: 'not-a-real-hash',
    },
  });

  return {
    slug,
    companyId,
    userId: signup.body.user.id,
    token: login.body.accessToken,
    refreshCookie,
    email,
    deviceId,
    colleagueId: colleague.id,
    colleagueEmail,
    projectId: project.id,
  };
}

/** Re-signs an access token's claims with overrides, using the real secret so the JWT guard accepts it. */
export function forgeAccess(token: string, overrides: Record<string, unknown>): string {
  const jwt = new JwtService();
  const { iat: _iat, exp: _exp, ...claims } = jwt.decode(token) as Record<string, unknown>;
  return jwt.sign({ ...claims, ...overrides }, { secret: process.env.JWT_ACCESS_SECRET!, expiresIn: 900 });
}

/** A validly signed refresh token for `sub` claiming company `cid`. */
export function forgeRefresh(claims: { sub: string; cid: string; sv: number; did: string }): string {
  return new JwtService().sign(
    { ...claims, typ: 'refresh' },
    { secret: process.env.JWT_REFRESH_SECRET!, expiresIn: 60 },
  );
}
