import { existsSync } from 'node:fs';
import path from 'node:path';
import { loadPilot } from './pilot/load';

/**
 * M7 Task 3: load the pilot templates (`pilot:migrate`'s output) into a NEW staging tenant through the
 * running API. Plain Node (process.env, global fetch): the production image runs it compiled with tsc.
 */

const HELP = `Usage: pnpm --filter @raseed/api pilot:load --company "<name>" [--url http://localhost:3000] [--out out/pilot]

Signs up a new company, creates its projects and a stores manager, and commits every template listed in
<out>/summary.json through the import centre. A template that does not validate stops the load: its issue
report is saved as <out>/<file>.issues.xlsx and the command exits 1.

Environment (secrets only from here, never flags):
  PILOT_OWNER_EMAIL, PILOT_OWNER_PASSWORD   the company's MANAGEMENT owner (required)
  PILOT_OWNER_NAME                          optional, default "Pilot owner"
  PILOT_SM_EMAIL                            the stores manager (required)
  PILOT_SM_NAME                             optional, default "Pilot stores manager"
  PILOT_PLATFORM_EMAIL, PILOT_PLATFORM_PASSWORD, PILOT_ACTIVATE_MONTHS
                                            optional: a platform admin records that many monthly
                                            manual payments so the company is ACTIVE past the trial
  PILOT_PLATFORM_ENROL=1                    let the loader enrol an un-enrolled platform admin itself and
                                            discard the secret: ONLY for a throwaway staging admin (the
                                            staging scripts set it). Without it an un-enrolled admin is
                                            refused with PILOT_PLATFORM_MFA_ENROLL_REQUIRED before any write

The stores manager's temporary password is written to <out>/stores-manager-credentials.txt (mode 0600);
no password is ever printed.

Refused with PILOT_COMPANY_EXISTS when the owner's email (or phone) already has an account. A company
name is NOT unique: the same name under a different owner email makes a second company.

Recovering from a load that stopped part-way: signup is the first write, so the half-loaded company and its
owner stay (there is no delete route; they are harmless on staging). Fix the cause, then rerun with a NEW
PILOT_OWNER_EMAIL and a new --company name (and a new PILOT_SM_EMAIL if the stores manager was already created).`;

function repoRoot(from: string): string {
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    if (path.dirname(dir) === dir) return path.resolve(from);
  }
}

function args(argv: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    if (flag === '--help' || flag === '-h') {
      out['help'] = 'yes';
      continue;
    }
    const m = /^--(url|out|company)(?:=(.*))?$/.exec(flag);
    if (!m) throw new Error(`unknown argument ${flag} (known: --url, --out, --company, --help)`);
    const value = m[2] ?? argv[++i];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    out[m[1]!] = value;
  }
  return out;
}

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (see --help)`);
  return value;
}

async function main(): Promise<void> {
  const a = args(process.argv.slice(2));
  // eslint-disable-next-line no-console
  const print = (line: string) => console.log(line);
  if (a['help']) return print(HELP);
  if (!a['company']) throw new Error('--company is required (see --help)');

  const platformEmail = process.env['PILOT_PLATFORM_EMAIL'];
  let platformAdmin: { email: string; password: string; months: number; enrol: boolean } | undefined;
  if (platformEmail) {
    const months = Number(process.env['PILOT_ACTIVATE_MONTHS'] ?? '1');
    if (!Number.isInteger(months) || months < 1 || months > 36) throw new Error('PILOT_ACTIVATE_MONTHS must be a whole number from 1 to 36');
    platformAdmin = { email: platformEmail, password: env('PILOT_PLATFORM_PASSWORD'), months, enrol: process.env['PILOT_PLATFORM_ENROL'] === '1' };
  }

  const result = await loadPilot({
    baseUrl: a['url'] ?? 'http://localhost:3000',
    outDir: path.resolve(repoRoot(process.cwd()), a['out'] ?? 'out/pilot'),
    companyName: a['company'],
    ownerEmail: env('PILOT_OWNER_EMAIL'),
    ownerPassword: env('PILOT_OWNER_PASSWORD'),
    ownerName: process.env['PILOT_OWNER_NAME'] || undefined,
    storesManagerEmail: env('PILOT_SM_EMAIL'),
    storesManagerName: process.env['PILOT_SM_NAME'] || undefined,
    platformAdmin,
    log: print,
  });
  print(`company ${result.companyId}: ${result.jobs.length} templates committed`);
  print(`stores manager credentials: ${result.storesManagerCredentialsFile}`);
  if (result.activatedUntil) print(`ACTIVE until ${result.activatedUntil}`);
  else print(`trial ends ${result.trialEndsAt}; after that the tenant is READ_ONLY (record the activation payments in the platform console)`);
}

main().catch((e: unknown) => {
  // eslint-disable-next-line no-console
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
