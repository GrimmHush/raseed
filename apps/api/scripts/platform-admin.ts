import { emailField, type PlatformAuditAction } from '@raseed/shared';
import { PlatformDirectoryService, type DirectoryAdminSummary } from '../src/platform/platform-directory.service';
import { PrismaService } from '../src/prisma/prisma.service';

/**
 * M11 Task 7 (Ruling M11-j): maintenance of platform admins from the command line, in place of the SQL the M10
 * runbook gave for deactivation. Run with production database access (docs/runbooks/platform-mfa.md section 3):
 *
 *   pnpm --filter @raseed/api platform:admin list
 *   pnpm --filter @raseed/api platform:admin deactivate --email ops@example.com
 *   pnpm --filter @raseed/api platform:admin reactivate --email ops@example.com
 *
 * `list` prints id, email, active, MFA enrolled and created-at, and nothing secret. `deactivate` bumps `sessionVersion`
 * (every token the admin holds dies at once) and REFUSES the last active admin, so the console cannot be locked out
 * by one command. Both audit with a null admin id (no admin acted), `details.via = 'cli'` and the target's id, never
 * the email, like PLATFORM_MFA_RESET. Everything goes through PlatformDirectoryService, built by hand because tsx
 * emits no decorator metadata (as in reset-platform-mfa.ts).
 */

/** The platform audit codes this script writes. Constants, so the web's tenant audit-label scanner does not read them. */
const ADMIN_DEACTIVATED: PlatformAuditAction = 'PLATFORM_ADMIN_DEACTIVATED';
const ADMIN_REACTIVATED: PlatformAuditAction = 'PLATFORM_ADMIN_REACTIVATED';

export interface PlatformAdminDeps {
  directory: PlatformDirectoryService;
}

/** Every admin, with nothing secret. */
export function listPlatformAdmins(deps: PlatformAdminDeps): Promise<DirectoryAdminSummary[]> {
  return deps.directory.listAdmins();
}

/** The `list` table: a header and one line per admin. */
export function formatAdminList(admins: DirectoryAdminSummary[]): string {
  const header = ['id', 'email', 'active', 'mfa', 'createdAt'];
  const rows = admins.map((a) => [a.id, a.email, a.active ? 'yes' : 'no', a.mfaEnrolled ? 'yes' : 'no', a.createdAt.toISOString()]);
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i]!)).join('  ').trimEnd();
  return [line(header), ...rows.map(line)].join('\n');
}

function parseEmail(rawEmail: string): string {
  const parsed = emailField.safeParse(rawEmail);
  if (!parsed.success) throw new Error('invalid input: email');
  return parsed.data;
}

/**
 * Deactivates one admin (sessions ended) and audits it. Throws with a plain message, changing nothing, for an invalid
 * or unknown email, an admin already inactive, or the last active admin (Ruling M11-j).
 */
export async function deactivatePlatformAdmin(rawEmail: string, deps: PlatformAdminDeps): Promise<{ id: string; email: string }> {
  const email = parseEmail(rawEmail);
  const before = await deps.directory.findAdmin({ email });
  if (!before) throw new Error(`no platform admin with email ${email}`);
  if (!before.active) throw new Error(`platform admin ${email} is already inactive`);
  const done = await deps.directory.deactivateAdmin(email);
  if (!done) {
    // Nothing changed. Either a parallel run deactivated them first, or they are the last active admin.
    const now = await deps.directory.findAdmin({ email });
    if (now && !now.active) throw new Error(`platform admin ${email} is already inactive`);
    throw new Error(`refusing to deactivate ${email}: they are the last active platform admin (create or reactivate another first)`);
  }
  await deps.directory.recordPlatformAudit({ platformAdminId: null, action: ADMIN_DEACTIVATED, details: { via: 'cli', targetAdminId: done.id } });
  return { id: done.id, email };
}

/** Reactivates one inactive admin and audits it. Their MFA enrolment is untouched (run `platform:reset-mfa` to re-enrol). */
export async function reactivatePlatformAdmin(rawEmail: string, deps: PlatformAdminDeps): Promise<{ id: string; email: string }> {
  const email = parseEmail(rawEmail);
  const before = await deps.directory.findAdmin({ email });
  if (!before) throw new Error(`no platform admin with email ${email}`);
  if (before.active) throw new Error(`platform admin ${email} is already active`);
  const done = await deps.directory.reactivateAdmin(email);
  if (!done) throw new Error(`platform admin ${email} is already active`);
  await deps.directory.recordPlatformAudit({ platformAdminId: null, action: ADMIN_REACTIVATED, details: { via: 'cli', targetAdminId: done.id } });
  return { id: done.id, email };
}

const USAGE = 'usage: platform:admin list | deactivate --email <email> | reactivate --email <email>';

/** `<command> --email x` (or `--email=x`). */
export function parseArgs(argv: string[]): { command?: string; email?: string } {
  const command = argv[0] && !argv[0].startsWith('--') ? argv[0] : undefined;
  for (let i = 0; i < argv.length; i++) {
    const m = /^--email(?:=(.*))?$/.exec(argv[i]!);
    if (m) return { command, email: m[1] ?? argv[i + 1] };
  }
  return { command };
}

async function main(): Promise<void> {
  const { command, email } = parseArgs(process.argv.slice(2));
  if (command !== 'list' && command !== 'deactivate' && command !== 'reactivate') throw new Error(USAGE);
  if (command !== 'list' && !email) throw new Error(USAGE);
  const prisma = new PrismaService();
  try {
    await prisma.onModuleInit(); // connects and runs the boot guard
    const deps = { directory: new PlatformDirectoryService(prisma) };
    if (command === 'list') {
      console.log(formatAdminList(await listPlatformAdmins(deps)));
    } else if (command === 'deactivate') {
      const done = await deactivatePlatformAdmin(email!, deps);
      console.log(`platform admin deactivated: ${done.email} (${done.id}). Every token they hold stopped working.`);
    } else {
      const done = await reactivatePlatformAdmin(email!, deps);
      console.log(`platform admin reactivated: ${done.email} (${done.id}). Run platform:reset-mfa if they must enrol again.`);
    }
  } finally {
    await prisma.onModuleDestroy();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
