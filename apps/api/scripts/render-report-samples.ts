import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  ReportId,
  Role,
  isCompanyWideReport,
  reportQuerySchemaFor,
  type CurrencyValue,
  type LocaleValue,
  type ReportIdValue,
} from '@raseed/shared';
import { BillingService } from '../src/billing/billing.service';
import { PdfRenderer } from '../src/reports/pdf.renderer';
import { renderReportHtml } from '../src/reports/pdf/report.template';
import { renderExcel } from '../src/reports/excel.renderer';
import type { ReportResult } from '../src/reports/report.types';
import { ReportsService } from '../src/reports/reports.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { ValuationService } from '../src/valuation/valuation.service';
import { buildLargeTenant } from '../test/perf/large-tenant';
import type { TestApp } from '../test/helpers/app';

/**
 * Checklist 06 (M13 Task 10): one sample of every report, as a PDF and an Excel file, in Arabic and in
 * English, for a person to open and read. The core (`renderReportSamples`) takes the same services the
 * reports controller uses (`ReportsService.run`, `PdfRenderer.prepare`, `renderExcel`) and returns the
 * bytes, plus the print template's HTML, so the Jest spec can assert on all three.
 *
 * Run: `pnpm --filter @raseed/api reports:samples` -> out/reports-samples/{ar,en}/<report>.{pdf,xlsx}.
 * That runs test/report-samples.e2e-spec.ts under Jest with REPORT_SAMPLES_OUT set (tsx cannot boot the
 * Nest app: esbuild emits no decorator metadata). It creates a tenant, so it runs against the TEST
 * database only (test/setup-env.ts points the app there; `assertTestDatabaseEnv` checks it).
 */

export interface ReportSample {
  id: ReportIdValue;
  locale: LocaleValue;
  result: ReportResult;
  /** The print template's output, before Chromium prints it. */
  html: string;
  pdf: Buffer;
  xlsx: Buffer;
}

export type SampleTenantOptions = { items?: number; projects?: number; movements?: number };

/** `stock-on-hand` for STOCK_ON_HAND: the controller's filename stem. */
export function sampleFileName(id: ReportIdValue): string {
  return id.toLowerCase().replace(/_/g, '-');
}

const LOCALES: readonly LocaleValue[] = ['ar', 'en'];

function isoDay(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Builds one small tenant (Task 2's `buildLargeTenant`, plus a transfer, an asset with an assignment, a
 * plan line and two returns, so those reports have rows) and renders every report in both languages as its MANAGEMENT user.
 */
export async function renderReportSamples(ctx: TestApp, opts: SampleTenantOptions = {}): Promise<ReportSample[]> {
  const built = await buildLargeTenant(ctx, { items: 30, projects: 2, movements: 300, ...opts });
  const { companyId, userId } = built.tenant;
  const fromProject = built.projectIds[0]!;
  const toProject = built.projectIds[1] ?? fromProject;

  if (toProject !== fromProject) {
    const transfer = await ctx.owner.transfer.create({
      data: { companyId, fromProjectId: fromProject, toProjectId: toProject, occurredAt: new Date(), dispatchedById: userId, docNo: 'TR-SAMPLE-1' },
    });
    await ctx.owner.transferLine.create({ data: { companyId, transferId: transfer.id, itemId: built.itemIds[1]!, sentQty: 3 } });
  }
  const asset = await ctx.owner.asset.create({
    data: { companyId, name: 'Drill', category: 'Tools', unitPrice: 450, totalQty: 4, serialNumbers: ['D-1', 'D-2'] },
  });
  await ctx.owner.assetAssignment.create({
    data: { companyId, assetId: asset.id, qty: 2, projectId: fromProject, issuedAt: new Date(), issuedById: userId },
  });
  await ctx.owner.planLine.create({ data: { companyId, projectId: fromProject, itemId: built.hotItemId, plannedQty: 120, block: 'A', element: 'Slab' } });

  const prisma = ctx.app.get(PrismaService);
  const reports = ctx.app.get(ReportsService);
  const pdfRenderer = ctx.app.get(PdfRenderer);
  const tenant = { companyId, userId, role: Role.MANAGEMENT, homeProjectId: null };

  // Final review M3: one return of each kind on the hot ledger, the latest rows in it, so RETURNS has rows. The
  // ledger is then valued again (the large tenant's own step), which prices both at its running average.
  const returnedAt = new Date();
  await ctx.owner.movement.createMany({
    data: [
      {
        companyId, projectId: fromProject, itemId: built.hotItemId, type: 'RETURN_FROM_SITE', direction: 'IN', qty: 2,
        occurredAt: returnedAt, createdById: userId, returnReason: 'EXCESS', returnNote: 'Left over after the slab pour',
      },
      {
        companyId, projectId: fromProject, itemId: built.hotItemId, type: 'RETURN_TO_SUPPLIER', direction: 'OUT', qty: 1,
        occurredAt: new Date(returnedAt.getTime() + 60_000), createdById: userId, returnReason: 'DAMAGED', docNo: 'RTS-SAMPLE-1',
      },
    ],
  });
  // M38 (D-242): one supplier written two ways, one receipt without a price, so PURCHASES shows a name and its notes.
  await ctx.owner.movement.createMany({
    data: [
      { supplier: 'Bamburi Cement', unitPrice: 790, pricePending: false },
      { supplier: 'BAMBURI CEMENT', unitPrice: null, pricePending: true },
    ].map((receipt, i) => ({
      companyId, projectId: fromProject, itemId: built.hotItemId, type: 'RECEIPT' as const, direction: 'IN' as const, qty: 5,
      occurredAt: new Date(returnedAt.getTime() + (i + 2) * 60_000), createdById: userId, ...receipt,
    })),
  });
  await prisma.runInTenant(tenant, () => ctx.app.get(ValuationService).recompute(fromProject, built.hotItemId, 'FULL'), { timeoutMs: 120_000 });

  const samples: ReportSample[] = [];
  for (const id of Object.values(ReportId)) {
    for (const locale of LOCALES) {
      // Everything the request reads happens inside the tenant transaction; the Chromium print runs after it.
      const prepared = await prisma.runInTenant(tenant, async () => {
        // The query as the controller validates it: period reports get the last month.
        const raw = { from: isoDay(-30), to: isoDay(1), ...(isCompanyWideReport(id) ? {} : { projectId: fromProject }) };
        const query = reportQuerySchemaFor(id).parse(raw);
        const result = await reports.run(id, query, locale);
        const company = await prisma.db.company.findFirstOrThrow({ select: { name: true, timezone: true, currency: true } });
        const user = await prisma.db.user.findFirstOrThrow({ where: { id: tenant.userId }, select: { name: true } });
        const printable = { ...result, companyWide: isCompanyWideReport(id) };
        const html = renderReportHtml(printable, {
          companyName: company.name,
          timezone: company.timezone,
          currency: company.currency as CurrencyValue,
          generatedBy: user.name,
        });
        const file = await pdfRenderer.prepare(printable, `${sampleFileName(id)}.pdf`);
        const xlsx = await renderExcel(result, { currency: await reports.companyCurrency() });
        return { result, html, file, xlsx };
      });
      samples.push({ id, locale, result: prepared.result, html: prepared.html, xlsx: prepared.xlsx, pdf: await prepared.file.produce() });
    }
  }
  return samples;
}

export interface InvoiceSample {
  locale: LocaleValue;
  pdf: Buffer;
}

/**
 * C20 (M15 Task 16, D-131): one PAID subscription invoice as the billing controller prints it
 * (`BillingService.printableInvoice`, then `PdfRenderer.prepare`), in Arabic and in English, for the native-speaker
 * read the close-out asks for. Checked out and paid through the services, so the period is the one the payment applied.
 */
export async function renderInvoiceSamples(ctx: TestApp, tenant: { companyId: string; userId: string }): Promise<InvoiceSample[]> {
  const prisma = ctx.app.get(PrismaService);
  const billing = ctx.app.get(BillingService);
  const pdfRenderer = ctx.app.get(PdfRenderer);
  const scope = { ...tenant, role: Role.MANAGEMENT, homeProjectId: null };
  const invoice = await prisma.runInTenant(scope, () => billing.checkout({ planId: 'BASIC', interval: 'MONTHLY' }));
  await prisma.runInTenant(scope, () =>
    billing.applyPayment(invoice.id, { amountKes: invoice.amountKes, method: 'MPESA', providerRef: 'QK7SAMPLE01', paidAt: new Date() }),
  );
  const samples: InvoiceSample[] = [];
  for (const locale of LOCALES) {
    const file = await prisma.runInTenant(scope, async () => {
      const { report } = await billing.printableInvoice(invoice.id, locale);
      return pdfRenderer.prepare(report, 'invoice.pdf');
    });
    samples.push({ locale, pdf: await file.produce() });
  }
  return samples;
}

/** Writes `<outDir>/{ar,en}/invoice.pdf` and returns the paths. */
export async function writeInvoiceSamples(samples: readonly InvoiceSample[], outDir: string): Promise<string[]> {
  const written: string[] = [];
  for (const s of samples) {
    const dir = path.join(outDir, s.locale);
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, 'invoice.pdf');
    await writeFile(file, s.pdf);
    written.push(file);
  }
  return written;
}

/** Writes `<outDir>/{ar,en}/<report>.{pdf,xlsx}` and returns the paths. */
export async function writeSamples(samples: readonly ReportSample[], outDir: string): Promise<string[]> {
  const written: string[] = [];
  for (const s of samples) {
    const dir = path.join(outDir, s.locale);
    await mkdir(dir, { recursive: true });
    for (const [ext, bytes] of [['pdf', s.pdf], ['xlsx', s.xlsx]] as const) {
      const file = path.join(dir, `${sampleFileName(s.id)}.${ext}`);
      await writeFile(file, bytes);
      written.push(file);
    }
  }
  return written;
}

function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

/**
 * The guard (same rule as e2e/assert-test-database.ts and test/setup-env.ts): every connection the app
 * will use must name the one database TEST_DATABASE_URL names. test/setup-env.ts, which the e2e Jest config
 * runs first, points DATABASE_URL and the rest at the TEST_* URLs; this checks that it did, so a sample
 * tenant is never created anywhere else. Returns the database NAME; it never prints a connection string.
 */
export function assertTestDatabaseEnv(env: NodeJS.ProcessEnv): string {
  const test = env['TEST_DATABASE_URL'];
  if (!test) throw new Error('TEST_DATABASE_URL must be set: report samples run against the test database only');
  const name = databaseName(test);
  for (const key of ['TEST_ADMIN_DATABASE_URL', 'DATABASE_URL', 'ADMIN_DATABASE_URL', 'AUTH_DATABASE_URL', 'PLATFORM_DATABASE_URL', 'MIGRATION_DATABASE_URL']) {
    const v = env[key];
    if (!v || databaseName(v) !== name) throw new Error(`${key} does not name the test database "${name}"; refusing to create sample tenants`);
  }
  return name;
}

/** The repo root's `out/reports-samples` (git-ignored), the default place the samples go. */
export function defaultSamplesDir(): string {
  for (let dir = __dirname; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return path.join(dir, 'out', 'reports-samples');
    if (path.dirname(dir) === dir) throw new Error('repo root not found');
  }
}
