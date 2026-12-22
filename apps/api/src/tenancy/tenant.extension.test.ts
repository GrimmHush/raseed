import { Prisma } from '@prisma/client';
import { ERROR_CODES } from '@raseed/shared';
import { buildTenantArgs } from './tenant.extension';
import { GLOBAL_MODELS, GLOBAL_MODELS_WITH_COMPANY_ID, TENANT_MODELS } from './tenant-models';

const COMPANY = '11111111-1111-1111-1111-111111111111';

describe('buildTenantArgs', () => {
  it('adds companyId to a findMany where clause', () => {
    const out = buildTenantArgs('Project', 'findMany', { where: { status: 'ACTIVE' } }, COMPANY);
    expect(out).toEqual({ where: { status: 'ACTIVE', companyId: COMPANY } });
  });

  it('adds a where clause when the call had none', () => {
    expect(buildTenantArgs('Project', 'count', {}, COMPANY)).toEqual({ where: { companyId: COMPANY } });
    expect(buildTenantArgs('Project', 'count', undefined, COMPANY)).toEqual({ where: { companyId: COMPANY } });
  });

  it('keys Company on its own id', () => {
    expect(buildTenantArgs('Company', 'findMany', {}, COMPANY)).toEqual({ where: { id: COMPANY } });
  });

  it('rejects a companyId the caller supplied for a different company', () => {
    // Defence against a service that forwards a client-supplied filter. Loud,
    // not a silent rewrite, so a forged deleteMany cannot become "delete my own rows".
    const forbidden = expect.objectContaining({ code: ERROR_CODES.FORBIDDEN });
    expect(() => buildTenantArgs('Project', 'findMany', { where: { companyId: 'someone-else' } }, COMPANY)).toThrow(forbidden);
    expect(() => buildTenantArgs('Project', 'deleteMany', { where: { companyId: 'someone-else' } }, COMPANY)).toThrow(forbidden);
    expect(() => buildTenantArgs('Company', 'findMany', { where: { id: 'someone-else' } }, COMPANY)).toThrow(forbidden);
  });

  it('allows a caller-supplied companyId that matches the context', () => {
    expect(buildTenantArgs('Project', 'findMany', { where: { companyId: COMPANY } }, COMPANY))
      .toEqual({ where: { companyId: COMPANY } });
  });

  it('rejects a forged companyId on create, createMany (any row) and upsert', () => {
    const forbidden = expect.objectContaining({ code: ERROR_CODES.FORBIDDEN });
    expect(() => buildTenantArgs('Project', 'create', { data: { name: 'A', companyId: 'x' } }, COMPANY)).toThrow(forbidden);
    expect(() => buildTenantArgs('Project', 'createMany', { data: [{ name: 'A' }, { name: 'B', companyId: 'x' }] }, COMPANY)).toThrow(forbidden);
    expect(() => buildTenantArgs('Project', 'upsert', { where: { id: 'p' }, create: { name: 'A', companyId: 'x' }, update: {} }, COMPANY)).toThrow(forbidden);
  });

  it('adds companyId to create data', () => {
    const out = buildTenantArgs('Project', 'create', { data: { name: 'SYMPHONY' } }, COMPANY);
    expect(out).toEqual({ data: { name: 'SYMPHONY', companyId: COMPANY } });
  });

  it('adds companyId to every row of createMany', () => {
    const out = buildTenantArgs('Project', 'createMany', { data: [{ name: 'A' }, { name: 'B' }] }, COMPANY);
    expect(out).toEqual({ data: [{ name: 'A', companyId: COMPANY }, { name: 'B', companyId: COMPANY }] });
  });

  it('scopes both halves of an upsert', () => {
    const out = buildTenantArgs('Project', 'upsert', { where: { id: 'p1' }, create: { name: 'A' }, update: { name: 'B' } }, COMPANY);
    expect(out).toEqual({ where: { id: 'p1' }, create: { name: 'A', companyId: COMPANY }, update: { name: 'B' } });
  });

  it('adds companyId to updateMany and deleteMany filters', () => {
    expect(buildTenantArgs('Project', 'updateMany', { where: { status: 'ACTIVE' }, data: { extraSeats: 1 } }, COMPANY))
      .toEqual({ where: { status: 'ACTIVE', companyId: COMPANY }, data: { extraSeats: 1 } });
    expect(buildTenantArgs('Project', 'deleteMany', {}, COMPANY))
      .toEqual({ where: { companyId: COMPANY } });
  });

  it('leaves a unique-keyed operation untouched, because Prisma rejects extra where keys there', () => {
    const args = { where: { id: 'p1' } };
    expect(buildTenantArgs('Project', 'findUnique', args, COMPANY)).toEqual(args);
    expect(buildTenantArgs('Project', 'delete', args, COMPANY)).toEqual(args);
  });

  it('passes a global model straight through', () => {
    expect(buildTenantArgs('Plan', 'findMany', { where: { id: 'BASIC' } }, COMPANY))
      .toEqual({ where: { id: 'BASIC' } });
  });
});

describe('TENANT_MODELS registry', () => {
  it('covers every Prisma model that has a companyId field', () => {
    // Guards the one mistake that silently leaks data: adding a tenant table
    // in a later milestone and forgetting to register it here.
    const missing = Prisma.dmmf.datamodel.models
      .filter((m) => m.fields.some((f) => f.name === 'companyId'))
      .map((m) => m.name)
      .filter((name) => !(name in TENANT_MODELS) && !GLOBAL_MODELS_WITH_COMPANY_ID.includes(name));
    expect(missing).toEqual([]);
  });

  it('exempts a companyId model from the guard above only when it is also explicitly global', () => {
    for (const name of GLOBAL_MODELS_WITH_COMPANY_ID) {
      expect(GLOBAL_MODELS).toContain(name);
      expect(name in TENANT_MODELS).toBe(false);
    }
  });

  it('registers the M2 tables on companyId', () => {
    // The guard above only proves no companyId model is missing; this pins that the M2
    // models exist in the generated client at all and are keyed the usual way.
    const models = Prisma.dmmf.datamodel.models.map((m) => m.name);
    for (const name of ['Transfer', 'TransferLine', 'EditRequest']) {
      expect(models).toContain(name);
      expect(TENANT_MODELS[name]).toBe('companyId');
    }
  });

  it('registers the M15 price tables: billing_notices per company, plan_prices global (D-117)', () => {
    const models = Prisma.dmmf.datamodel.models.map((m) => m.name);
    expect(models).toEqual(expect.arrayContaining(['BillingNotice', 'PlanPrice']));
    expect(TENANT_MODELS['BillingNotice']).toBe('companyId');
    expect(GLOBAL_MODELS).toContain('PlanPrice');
    expect('PlanPrice' in TENANT_MODELS).toBe(false);
  });

  it('registers payment_attempt_outcomes per company (M15, D-123)', () => {
    expect(Prisma.dmmf.datamodel.models.map((m) => m.name)).toContain('PaymentAttemptOutcome');
    expect(TENANT_MODELS['PaymentAttemptOutcome']).toBe('companyId');
  });

  it('registers the M17c tables: four per company, terms_versions global (C3, C5, C8)', () => {
    const models = Prisma.dmmf.datamodel.models.map((m) => m.name);
    for (const name of ['TermsAcceptance', 'TermsBannerState', 'TermsEmailSend', 'PaymentRefund']) {
      expect(models).toContain(name);
      expect(TENANT_MODELS[name]).toBe('companyId');
    }
    expect(models).toContain('TermsVersion');
    expect(GLOBAL_MODELS).toContain('TermsVersion');
    expect('TermsVersion' in TENANT_MODELS).toBe(false);
  });

  it('registers the M31 Paddle tables per company (D-201)', () => {
    const models = Prisma.dmmf.datamodel.models.map((m) => m.name);
    for (const name of ['ProviderSubscription', 'ProviderTransactionRecord', 'ProviderAdjustment']) {
      expect(models).toContain(name);
      expect(TENANT_MODELS[name]).toBe('companyId');
    }
  });

  it('registers the M18 metrics rollups per company (M18-c)', () => {
    const models = Prisma.dmmf.datamodel.models.map((m) => m.name);
    for (const name of ['CompanyActivityWeek', 'CompanyMilestone']) {
      expect(models).toContain(name);
      expect(TENANT_MODELS[name]).toBe('companyId');
    }
  });

  it('accounts for every Prisma model as either tenant-scoped or explicitly global', () => {
    const unaccounted = Prisma.dmmf.datamodel.models
      .map((m) => m.name)
      .filter((name) => !(name in TENANT_MODELS) && !GLOBAL_MODELS.includes(name));
    expect(unaccounted).toEqual([]);
  });
});

describe('error code', () => {
  it('uses the shared TENANT_CONTEXT_MISSING code', () => {
    expect(ERROR_CODES.TENANT_CONTEXT_MISSING).toBe('TENANT_CONTEXT_MISSING');
  });
});
