import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { LEGACY_REFRESH_COOKIE, REFRESH_COOKIE } from '../../src/auth/refresh-cookie';
import { base32Decode, TOTP_PERIOD_SECONDS, totpAt } from '../../src/common/mfa/totp';
import type { MigrationSummary } from './index';

/**
 * M7 Task 3: loads Task 2's templates into a fresh staging tenant through the public HTTP API only
 * (global fetch), the way a customer would: signup, a free plan change in the trial when the plan
 * holds fewer projects than the pilot needs (D-048), the projects, a stores manager, then each
 * template through the import centre. Optionally a platform admin's manual payments make the company
 * ACTIVE past the 7-day trial (amendment A5).
 *
 * No exceljs here (and nothing that pulls it in): the production image runs this compiled with plain
 * tsc. `import type` of the migration's summary is erased at compile time.
 *
 * Rulings (Task 3): the API cannot set a user's password, so the stores manager signs in with the
 * temporary password `POST /users` returns; it is kept in memory, written only to
 * `<outDir>/stores-manager-credentials.txt` (mode 0600) for the hand-over, and never printed.
 * M8 Task 9: that temporary password must be changed first, so the loader changes it to an unseen
 * throwaway, imports, and then the owner resets it; the file holds the reset's temporary password.
 * Signup refuses a taken email or phone (an owner email counts as taken when a variant of it, a plus-tag or
 * Gmail dots, already signed a company up: D-095) and a throwaway email domain; the same company name under a
 * different owner mailbox is NOT caught: it makes a second company. A rerun needs a new mailbox, not a plus-tag.
 */

export interface LoadOptions {
  baseUrl: string;
  outDir: string;
  companyName: string;
  ownerEmail: string;
  ownerPassword: string;
  ownerName?: string;
  storesManagerEmail: string;
  storesManagerName?: string;
  /**
   * `enrol`: the loader may enrol an un-enrolled admin itself (and discard the secret). Only for a throwaway
   * staging admin (`PILOT_PLATFORM_ENROL=1`, passed by staging-up.sh and staging-smoke.sh); without it an
   * un-enrolled admin is refused before anything is written, so a run against production cannot lock the owner out.
   */
  platformAdmin?: { email: string; password: string; months: number; enrol: boolean };
  /** Progress lines; never carries a password. Defaults to nothing. */
  log?: (line: string) => void;
}

export interface LoadResult {
  companyId: string;
  projects: Record<string, string>;
  jobs: { file: string; status: 'COMMITTED'; rows: number; negatives: number }[];
  /** The last paid period's end, or null when no platform admin was given. */
  activatedUntil: string | null;
  /** When the trial ends; without `platformAdmin` the tenant is READ_ONLY after it. */
  trialEndsAt: string;
  storesManagerCredentialsFile: string;
}

export type PilotLoadErrorCode =
  | 'PILOT_COMPANY_EXISTS'
  | 'PILOT_SUMMARY_INVALID'
  | 'PILOT_IMPORT_NOT_VALIDATED' | 'PILOT_HTTP_FAILED' | 'PILOT_PAYMENT_UNAPPLIED' | 'PILOT_PLATFORM_MFA_ENROLLED'
  | 'PILOT_PLATFORM_MFA_ENROLL_REQUIRED';

/** A script error (not an API code): the CLI prints the message and exits 1. */
export class PilotLoadError extends Error {
  constructor(
    readonly code: PilotLoadErrorCode,
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = 'PilotLoadError';
  }
}

export const CREDENTIALS_FILE = 'stores-manager-credentials.txt';
const REQUIRED_PROJECTS = 3;
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

interface ImportJob {
  id: string;
  status: string;
  rowCount: number;
  negativeKey?: string | null;
  issues: { severity: string; code: string }[];
}
interface Invoice {
  id: string;
  amountKes: number;
}
/** `GET /billing/plans`: the API fills the prices from the `plan_prices` row in effect (planView, D-117), never from `plans`. */
interface Plan {
  id: string;
  maxProjects: number | null;
  monthlyPriceKes: number;
}
interface BillingSummary {
  subscription: { status: string; planId: string; trialEndsAt: string | null; periodEndsAt: string | null };
  plan: Plan;
}

/**
 * `base` + `route`, keeping any path on the base. `new URL('/auth/login', 'http://host/api')` drops `/api`, and the
 * web origin serves the API under exactly that prefix (D-006), so `--url https://<web>/api` must work.
 */
export function apiUrl(base: string, route: string): string {
  return `${base.replace(/\/+$/, '')}/${route.replace(/^\/+/, '')}`;
}

class Api {
  constructor(private readonly baseUrl: string) {}

  async request<T>(
    method: string,
    route: string,
    opts: { token?: string; json?: unknown; form?: FormData; cookie?: string } = {},
  ): Promise<{ status: number; body: T; setCookies: string[] }> {
    const headers: Record<string, string> = {};
    if (opts.token) headers['authorization'] = `Bearer ${opts.token}`;
    if (opts.cookie) headers['cookie'] = opts.cookie;
    let body: string | FormData | undefined;
    if (opts.json !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(opts.json);
    } else if (opts.form) body = opts.form;
    const res = await fetch(apiUrl(this.baseUrl, route), { method, headers, body });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text === '' ? null : JSON.parse(text);
    } catch {
      parsed = null;
    }
    return { status: res.status, body: parsed as T, setCookies: res.headers.getSetCookie() };
  }

  /** A 2xx body, or PILOT_HTTP_FAILED naming the route, the status and the API's error code (never the request). */
  async ok<T>(method: string, route: string, opts: { token?: string; json?: unknown; form?: FormData; cookie?: string } = {}): Promise<T> {
    const res = await this.request<T>(method, route, opts);
    if (res.status < 200 || res.status > 299) throw httpFailed(method, route, res);
    return res.body;
  }

  async download(route: string, token: string): Promise<Buffer> {
    const res = await fetch(apiUrl(this.baseUrl, route), { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) throw httpFailed('GET', route, { status: res.status, body: null });
    return Buffer.from(await res.arrayBuffer());
  }
}

/**
 * The refresh cookie (`name=value`) from a response's Set-Cookie headers: `__Host-raseed_refresh` from a production
 * API, `raseed_rt` from one over plain http (D-108).
 */
function refreshCookie(setCookies: string[]): string {
  const pairs = setCookies.map((c) => c.split(';')[0]!);
  const found = [REFRESH_COOKIE, LEGACY_REFRESH_COOKIE]
    .map((name) => pairs.find((c) => c.startsWith(`${name}=`)))
    .find((c) => c !== undefined);
  if (!found) throw new PilotLoadError('PILOT_HTTP_FAILED', 'the API sent no refresh cookie');
  return found;
}

function httpFailed(method: string, route: string, res: { status: number; body: unknown }): PilotLoadError {
  const code = (res.body as { code?: unknown } | null)?.code;
  return new PilotLoadError('PILOT_HTTP_FAILED', `${method} ${route} answered ${res.status}${typeof code === 'string' ? ` ${code}` : ''}`);
}

export async function loadPilot(opts: LoadOptions): Promise<LoadResult> {
  const log = opts.log ?? (() => undefined);
  const api = new Api(opts.baseUrl);
  const summary = JSON.parse(await readFile(path.join(opts.outDir, 'summary.json'), 'utf8')) as MigrationSummary;
  const projectNames = [...new Set(summary.templates.flatMap((t) => (t.project === null ? [] : [t.project])))];
  // The stores manager's home project is the first one (Q1: every seat belongs to a project).
  if (projectNames.length === 0) throw new PilotLoadError('PILOT_SUMMARY_INVALID', `${path.join(opts.outDir, 'summary.json')} names no project`);

  // 0. Final review I1: without the enrolment opt-in the loader can never sign the admin in (MFA is mandatory),
  // so it finds out which refusal applies before the first write, and the run leaves nothing behind.
  if (opts.platformAdmin && !opts.platformAdmin.enrol) await refuseWithoutEnrolment(api, opts.platformAdmin);

  // 1. Signup: the first write. A taken owner email or phone means this tenant (or that person) already exists.
  const signup = await api.request<{ accessToken: string; company: { id: string }; code?: string }>('POST', '/auth/signup', {
    json: { companyName: opts.companyName, name: opts.ownerName ?? 'Pilot owner', email: opts.ownerEmail, password: opts.ownerPassword, locale: 'en' },
  });
  if (signup.status === 409 && (signup.body?.code === 'EMAIL_TAKEN' || signup.body?.code === 'PHONE_TAKEN')) {
    throw new PilotLoadError('PILOT_COMPANY_EXISTS', `the owner ${opts.ownerEmail} already has an account; this run wrote nothing. If an earlier load stopped part-way, that company stays (it is harmless on staging): rerun with a new PILOT_OWNER_EMAIL (a different mailbox: a plus-tag of the same one is taken too, D-095) and a new --company name (and a new PILOT_SM_EMAIL if that user was already created)`);
  }
  if (signup.status !== 201) throw httpFailed('POST', '/auth/signup', signup);
  let owner = signup.body.accessToken;
  let ownerCookie = refreshCookie(signup.setCookies);
  const companyId = signup.body.company.id;
  log(`signed up ${opts.companyName} (${companyId})`);

  // 2. D-048: a free plan change in the trial when the plan holds fewer projects than the pilot.
  let billing = await api.ok<BillingSummary>('GET', '/billing/summary', { token: owner });
  const needed = Math.max(REQUIRED_PROJECTS, projectNames.length);
  if (billing.plan.maxProjects !== null && billing.plan.maxProjects < needed) {
    const { plans } = await api.ok<{ plans: Plan[] }>('GET', '/billing/plans', { token: owner });
    const fit = plans.filter((p) => p.maxProjects === null || p.maxProjects >= needed).sort((a, b) => a.monthlyPriceKes - b.monthlyPriceKes)[0];
    if (!fit) throw new PilotLoadError('PILOT_HTTP_FAILED', `no plan holds ${needed} projects`);
    billing = await api.ok<BillingSummary>('POST', '/billing/plan', { token: owner, json: { planId: fit.id } });
    log(`plan changed to ${fit.id} during the trial`);
  }
  const trialEndsAt = billing.subscription.trialEndsAt ?? '';

  // 3. The projects, named as the templates are.
  const projects: Record<string, string> = {};
  for (const name of projectNames) {
    projects[name] = (await api.ok<{ id: string }>('POST', '/projects', { token: owner, json: { name } })).id;
    log(`project ${name} created`);
    if (Object.keys(projects).length === 1) {
      // The first project becomes the owner's home project, so the access token's claim is stale:
      // refresh, as the web client does (the refresh re-reads the row).
      const refreshed = await api.request<{ accessToken: string }>('POST', '/auth/refresh', { cookie: ownerCookie });
      if (refreshed.status !== 200) throw httpFailed('POST', '/auth/refresh', refreshed);
      owner = refreshed.body.accessToken;
      ownerCookie = refreshCookie(refreshed.setCookies);
    }
  }

  // 4. The stores manager (a different user from the owner, so the owner's session stays).
  const created = await api.ok<{ user: { id: string }; temporaryPassword: string }>('POST', '/users', {
    token: owner,
    json: { name: opts.storesManagerName ?? 'Pilot stores manager', email: opts.storesManagerEmail, role: 'STORES_MANAGER', homeProjectId: projects[projectNames[0]!], locale: 'en' },
  });
  log('stores manager created');
  const smTemp = (
    await api.ok<{ accessToken: string }>('POST', '/auth/login', {
      json: { identifier: opts.storesManagerEmail, password: created.temporaryPassword, deviceId: `pilot-load-${randomUUID()}` },
    })
  ).accessToken;
  // M8 Task 9: a temporary password must be changed before any other route answers. The loader changes it to a
  // throwaway nobody ever sees, imports as the stores manager, and then has the owner reset it (step 5b), so the
  // person who takes over still gets a temporary password and the forced change at their first sign-in.
  const sm = (
    await api.ok<{ accessToken: string }>('POST', '/auth/change-password', {
      token: smTemp,
      json: { currentPassword: created.temporaryPassword, newPassword: randomBytes(24).toString('base64url') },
    })
  ).accessToken;

  // 5. Each template through the import centre, items first.
  const jobs: LoadResult['jobs'] = [];
  for (const t of summary.templates) {
    const form = new FormData();
    form.append('kind', t.kind);
    if (t.project !== null) form.append('projectId', projects[t.project]!);
    form.append('file', new Blob([await readFile(path.join(opts.outDir, t.file))], { type: XLSX }), t.file);
    const job = await api.ok<ImportJob>('POST', '/imports', { token: sm, form });
    if (job.status !== 'VALIDATED') {
      const issuesFile = path.join(opts.outDir, `${t.file}.issues.xlsx`);
      await writeFile(issuesFile, await api.download(`/imports/${job.id}/issues.xlsx`, sm));
      throw new PilotLoadError('PILOT_IMPORT_NOT_VALIDATED', `${t.file} is ${job.status}; the issue report is at ${issuesFile}`);
    }
    // D-042: negative history commits only with the acknowledgement bound to this validation.
    const negatives = job.issues.filter((i) => i.code === 'NEGATIVE_BALANCE').length;
    const body = negatives > 0 ? { acceptNegative: true, negativeKey: job.negativeKey } : {};
    const done = await api.ok<ImportJob>('POST', `/imports/${job.id}/commit`, { token: sm, json: body });
    if (done.status !== 'COMMITTED') throw new PilotLoadError('PILOT_HTTP_FAILED', `${t.file} commit ended ${done.status}`);
    jobs.push({ file: t.file, status: 'COMMITTED', rows: done.rowCount, negatives });
    log(`${t.file}: ${done.rowCount} rows committed${negatives > 0 ? `, ${negatives} negative-balance warnings accepted` : ''}`);
  }

  // 5b. The owner resets the stores manager's password: a fresh temporary one, changed at first sign-in. Written
  // only now, so the file never holds a password that no longer works. A load that stops before this leaves the
  // stores manager with the throwaway: the owner resets it from Users.
  const reset = await api.ok<{ temporaryPassword: string }>('POST', `/users/${created.user.id}/reset-password`, { token: owner });
  const storesManagerCredentialsFile = path.join(opts.outDir, CREDENTIALS_FILE);
  // Removed first so the 0600 mode applies to a fresh file (the mode is best effort on Windows).
  await rm(storesManagerCredentialsFile, { force: true });
  await writeFile(storesManagerCredentialsFile, `email: ${opts.storesManagerEmail}\npassword: ${reset.temporaryPassword}\n`, { mode: 0o600 });
  log(`stores manager credentials written to ${storesManagerCredentialsFile} (a temporary password, changed at first sign-in)`);

  // 6. Amendment A5: monthly manual payments, each an early renewal stacked on the last (D-050).
  let activatedUntil: string | null = null;
  if (opts.platformAdmin) {
    const admin = await platformSignIn(api, opts.platformAdmin, log);
    for (let m = 1; m <= opts.platformAdmin.months; m++) {
      const invoice = await api.ok<Invoice>('POST', '/billing/checkout', { token: owner, json: { planId: billing.subscription.planId, interval: 'MONTHLY' } });
      const paid = await api.ok<{ outcome: string; reason?: string }>('POST', `/platform/companies/${companyId}/payments`, {
        token: admin,
        json: { invoiceId: invoice.id, amountKes: invoice.amountKes, method: 'BANK_TRANSFER', reference: `PILOT-STAGING-${m}`, paidAt: new Date().toISOString(), note: 'Staging activation (load-pilot)' },
      });
      if (paid.outcome !== 'APPLIED') throw new PilotLoadError('PILOT_PAYMENT_UNAPPLIED', `payment ${m} was not applied (${paid.reason ?? 'no reason'})`);
    }
    const after = await api.ok<BillingSummary>('GET', '/billing/summary', { token: owner });
    activatedUntil = after.subscription.periodEndsAt;
    log(`company ${after.subscription.status} until ${activatedUntil ?? '-'}`);
  }

  return { companyId, projects, jobs, activatedUntil, trialEndsAt, storesManagerCredentialsFile };
}

/**
 * The platform admin's two-step sign-in (M10 gap 7), for the activation payments. Only with `enrol` (a FRESH,
 * throwaway staging admin created just before by create-platform-admin): the loader enrols it through the API
 * with a code computed here, and keeps neither the secret nor the recovery codes, so a person signing in to the
 * console later first has the admin's MFA reset (`platform:reset-mfa`, docs/runbooks/platform-mfa.md) and enrols
 * their own device. An admin who has already enrolled cannot be driven from here: that is refused, and nothing is paid.
 */
async function platformSignIn(
  api: Api,
  admin: { email: string; password: string; enrol: boolean },
  log: (line: string) => void,
): Promise<string> {
  const step = await platformPasswordStep(api, admin);
  if (step.status !== 'MFA_ENROLL_REQUIRED') throw enrolledError(admin.email);
  if (!admin.enrol) throw enrolRequiredError(admin.email);
  const { secret } = await api.ok<{ secret: string }>('POST', '/platform/auth/mfa/enroll/start', { json: { mfaToken: step.mfaToken } });
  const code = totpAt(base32Decode(secret), BigInt(Math.floor(Date.now() / (TOTP_PERIOD_SECONDS * 1000))));
  const { accessToken } = await api.ok<{ accessToken: string }>('POST', '/platform/auth/mfa/enroll/confirm', {
    json: { mfaToken: step.mfaToken, code },
  });
  log(`platform admin ${admin.email} enrolled by the loader (secret and recovery codes not kept: reset with platform:reset-mfa before a person signs in)`);
  return accessToken;
}

/** Without `enrol`: the password step only, to name the right refusal. It always throws. */
async function refuseWithoutEnrolment(api: Api, admin: { email: string; password: string }): Promise<never> {
  const step = await platformPasswordStep(api, admin);
  throw step.status === 'MFA_ENROLL_REQUIRED' ? enrolRequiredError(admin.email) : enrolledError(admin.email);
}

function platformPasswordStep(api: Api, admin: { email: string; password: string }): Promise<{ status: string; mfaToken: string }> {
  return api.ok<{ status: string; mfaToken: string }>('POST', '/platform/auth/login', { json: { email: admin.email, password: admin.password } });
}

function enrolledError(email: string): PilotLoadError {
  return new PilotLoadError(
    'PILOT_PLATFORM_MFA_ENROLLED',
    `platform admin ${email} has enrolled an authenticator, so the loader cannot sign in as it; record the activation payments in the console instead`,
  );
}

function enrolRequiredError(email: string): PilotLoadError {
  return new PilotLoadError(
    'PILOT_PLATFORM_MFA_ENROLL_REQUIRED',
    `platform admin ${email} has not enrolled an authenticator, and the loader enrols one only with PILOT_PLATFORM_ENROL=1 (a throwaway staging admin: it discards the secret). Sign in to the platform console and enrol first, then record the activation payments in the console; this run wrote nothing`,
  );
}
