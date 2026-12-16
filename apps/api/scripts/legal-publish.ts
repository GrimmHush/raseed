import { readFileSync, statSync } from 'node:fs';
import { userInfo } from 'node:os';
import { termsVersionProblems, type PlatformAuditAction, type TermsVersionDraft } from '@raseed/shared';
import { safeTrace } from '../src/common/errors/safe-error';
import { PlatformDirectoryService } from '../src/platform/platform-directory.service';
import { PrismaService } from '../src/prisma/prisma.service';

/**
 * M17c (owner answers T2, T3; controller ruling C3): publishes a Terms of Service version from the command line, run
 * like billing:set-price with production database access (docs/runbooks/legal-publish.md):
 *
 *   pnpm --filter @raseed/api legal:publish --version 2027-02-01 --effective-at now|YYYY-MM-DD|<instant with zone> \
 *     [--material] --summary-en "..." --summary-ar "..." --body-en-file terms.en.md --body-ar-file terms.ar.md [--by <operator>] [--execute]
 *   (in the image: node dist/scripts/legal-publish.js ...)
 *
 * Without `--execute` it is a dry run: it reads both bodies, runs every check and prints what it would publish, writing
 * nothing. `--effective-at` is `now` (a minor version in effect at once), a bare date (00:00 Africa/Nairobi), or an
 * ISO instant with a zone. The checks (`termsVersionProblems`, shared): the version is `YYYY-MM-DD` or `YYYY-MM-DD.N`
 * and later than the latest published one; the effective date is not before now nor before the latest version's; a
 * `--material` version takes effect at least 30 days after now; both summaries and both bodies are non-empty. The
 * database holds the same rules (CHECKs) and stamps `publishedAt` itself (trigger terms_versions_published_now).
 * Publishing writes one `terms_versions` row and one `TERMS_VERSION_PUBLISHED` platform audit row with a null admin id
 * and `details.via = 'cli'`. A published version is never edited: a correction is a new version. Everything goes
 * through PlatformDirectoryService, built by hand because tsx emits no decorator metadata (as set-plan-price.ts).
 */

/** The platform audit code this script writes. A constant, so the web's tenant audit-label scanner does not read it. */
const TERMS_VERSION_PUBLISHED: PlatformAuditAction = 'TERMS_VERSION_PUBLISHED';

const NAIROBI_OFFSET_MS = 3 * 60 * 60 * 1000; // Africa/Nairobi is UTC+3 all year, no DST.
/** A body file larger than this is refused: a Terms text is tens of kilobytes. */
const BODY_MAX_BYTES = 1024 * 1024;

const USAGE =
  'usage: legal:publish --version YYYY-MM-DD[.N] --effective-at now|YYYY-MM-DD|<ISO instant with zone> [--material] --summary-en <text> --summary-ar <text> --body-en-file <path> --body-ar-file <path> [--by <operator>] [--execute]';

export interface PublishArgs {
  version: string;
  effectiveAt: string;
  material: boolean;
  summaryEn: string;
  summaryAr: string;
  bodyEnFile: string;
  bodyArFile: string;
  by?: string;
  execute: boolean;
}

export interface PublishDeps {
  directory: PlatformDirectoryService;
  /** Who ran it, for `createdBy` (`cli:<operator>`). */
  operator: string;
}

export interface PublishResult {
  draft: TermsVersionDraft;
  latest: string | null;
  published: boolean;
}

const VALUE_FLAGS = {
  '--version': 'version',
  '--effective-at': 'effectiveAt',
  '--summary-en': 'summaryEn',
  '--summary-ar': 'summaryAr',
  '--body-en-file': 'bodyEnFile',
  '--body-ar-file': 'bodyArFile',
  '--by': 'by',
} as const;

/** The flags, `--flag value` or `--flag=value`. Throws the usage line on anything else or a missing required flag. */
export function parsePublishArgs(argv: string[]): PublishArgs {
  const out: Partial<PublishArgs> = { material: false, execute: false };
  for (let i = 0; i < argv.length; i++) {
    const m = /^(--[a-z-]+)(?:=([\s\S]*))?$/.exec(argv[i]!);
    if (!m) throw new Error(USAGE);
    const flag = m[1]!;
    if ((flag === '--material' || flag === '--execute') && m[2] === undefined) {
      out[flag === '--material' ? 'material' : 'execute'] = true;
      continue;
    }
    if (!(flag in VALUE_FLAGS)) throw new Error(USAGE);
    const value = m[2] ?? argv[++i];
    if (value === undefined) throw new Error(USAGE);
    out[VALUE_FLAGS[flag as keyof typeof VALUE_FLAGS]] = value;
  }
  for (const key of ['version', 'effectiveAt', 'summaryEn', 'summaryAr', 'bodyEnFile', 'bodyArFile'] as const) {
    if (out[key] === undefined) throw new Error(USAGE);
  }
  return out as PublishArgs;
}

/** `now`, a bare `YYYY-MM-DD` (00:00 Africa/Nairobi), or an ISO instant with a zone (`Z` or `±hh:mm`). */
export function parseEffectiveAt(value: string, now: Date): Date {
  if (value === 'now') return now;
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (day) {
    const utc = Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
    if (new Date(utc).toISOString().slice(0, 10) !== value) throw new Error('invalid input: --effective-at must be a real date');
    return new Date(utc - NAIROBI_OFFSET_MS);
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value))) {
    return new Date(Date.parse(value));
  }
  throw new Error('invalid input: --effective-at must be now, YYYY-MM-DD, or an ISO instant with a zone (2027-02-01T00:00:00+03:00)');
}

/** A Markdown body, UTF-8, without a byte-order mark. */
function readBody(path: string, flag: string): string {
  let size: number;
  try {
    size = statSync(path).size;
  } catch {
    throw new Error(`refusing: ${flag} ${path} cannot be read`);
  }
  if (size > BODY_MAX_BYTES) throw new Error(`refusing: ${flag} ${path} is larger than ${BODY_MAX_BYTES} bytes`);
  return readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
}

/** Checks the draft and, with `execute`, publishes it. Throws a plain message, changing nothing, when a check fails. */
export async function publishTerms(args: PublishArgs, deps: PublishDeps, now: Date = new Date()): Promise<PublishResult> {
  const draft: TermsVersionDraft = {
    version: args.version,
    publishedAt: now,
    effectiveAt: parseEffectiveAt(args.effectiveAt, now),
    isMaterial: args.material,
    summaryEn: args.summaryEn.trim(),
    summaryAr: args.summaryAr.trim(),
    bodyEn: readBody(args.bodyEnFile, '--body-en-file'),
    bodyAr: readBody(args.bodyArFile, '--body-ar-file'),
  };
  const latest = await deps.directory.latestTermsVersion();
  const problems = termsVersionProblems(draft, latest);
  if (problems.length > 0) throw new Error(`refusing ${args.version}:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  if (!args.execute) return { draft, latest: latest?.version ?? null, published: false };

  const createdBy = `cli:${deps.operator}`.slice(0, 100);
  const { version, effectiveAt, isMaterial, summaryEn, summaryAr, bodyEn, bodyAr } = draft;
  const { created } = await deps.directory.insertTermsVersion({ version, effectiveAt, isMaterial, summaryEn, summaryAr, bodyEn, bodyAr, createdBy });
  if (!created) throw new Error(`refusing ${version}: that version is already published`);
  await deps.directory.recordPlatformAudit({
    platformAdminId: null,
    action: TERMS_VERSION_PUBLISHED,
    details: { via: 'cli', version, effectiveAt: effectiveAt.toISOString(), isMaterial, createdBy },
  });
  return { draft, latest: latest?.version ?? null, published: true };
}

/** What a run did or would do: the version, its dates, the summaries and the bodies' size. */
export function formatPublishPlan(r: PublishResult): string {
  const d = r.draft;
  const firstLine = (body: string) => body.split('\n').find((l) => l.trim().length > 0)?.trim() ?? '';
  return [
    r.published ? `published Terms version ${d.version}` : `DRY RUN: would publish Terms version ${d.version} (add --execute to publish)`,
    `  latest published before: ${r.latest ?? 'none'}`,
    `  ${d.isMaterial ? 'material' : 'minor'}; effective ${d.effectiveAt.toISOString()} (published at the database's now)`,
    `  summary en: ${d.summaryEn}`,
    `  summary ar: ${d.summaryAr}`,
    `  body en: ${d.bodyEn.length} characters, starting "${firstLine(d.bodyEn)}"`,
    `  body ar: ${d.bodyAr.length} characters, starting "${firstLine(d.bodyAr)}"`,
  ].join('\n');
}

async function main(): Promise<void> {
  const args = parsePublishArgs(process.argv.slice(2));
  const prisma = new PrismaService();
  try {
    await prisma.onModuleInit(); // connects and runs the boot guard
    const directory = new PlatformDirectoryService(prisma);
    const result = await publishTerms(args, { directory, operator: args.by ?? userInfo().username }, new Date());
    console.log(formatPublishPlan(result));
  } finally {
    await prisma.close();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    // A refusal or a usage line is a plain Error whose message is written for the operator. Anything else (Prisma, the
    // driver, a bug) goes through safeTrace: its class, code and frames, never a message that may quote a URL.
    console.error(error instanceof Error && error.constructor === Error ? error.message : safeTrace(error));
    process.exit(1);
  });
}
