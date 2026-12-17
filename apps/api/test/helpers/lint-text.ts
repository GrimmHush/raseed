import { execFile } from 'node:child_process';
import path from 'node:path';

/**
 * Lints given source text through a package's REAL ESLint config, in a child `node` process.
 *
 * Why a child: ESLint 9 loads `eslint.config.mjs` with a native dynamic `import()`, and jest 29 runs every module in
 * a vm that refuses one without `--experimental-vm-modules` (ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG). The child
 * is plain Node, so the same helper drives ESLint 8 (eslintrc) and 9 (flat config) unchanged, which is what lets the
 * lint characterization tests (lint-guards.test.ts, valuation-lint.test.ts) prove the M18 migration (D-164) kept
 * every guard. `new ESLint({ cwd })` finds the config the way `pnpm -r lint` does, from the package directory.
 *
 * Cases are batched: one child per package directory, because each child re-reads the config and builds the
 * TypeScript program for `parserOptions.project`, which takes seconds. Register every case, then `run()` once in a
 * `beforeAll`, then read each case's messages.
 *
 * TSESTREE_SINGLE_RUN=false: under CI=true typescript-eslint infers a single CLI run and parses each file's FIRST
 * lint from a program built from the disk, so `lintText` would lint the real file instead of the code given. A
 * long-lived (IDE) session opts out the same way.
 */

export interface LintMessage {
  ruleId: string | null;
  message: string;
  fatal?: boolean;
}

/** Runs in the child, as CommonJS: `require('eslint')` resolves from the package directory (the root dependency). */
const CHILD = `
const path = require('node:path');
const { ESLint } = require('eslint');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { input += c; });
process.stdin.on('end', async () => {
  try {
    const cases = JSON.parse(input);
    const eslint = new ESLint({ cwd: process.cwd() });
    const out = [];
    for (const c of cases) {
      const [result] = await eslint.lintText(c.code, { filePath: path.join(process.cwd(), c.file) });
      out.push((result ? result.messages : []).map((m) => ({ ruleId: m.ruleId, message: m.message, fatal: m.fatal })));
    }
    process.stdout.write('\\n@@LINT-RESULT@@' + JSON.stringify({ eslint: ESLint.version, out }));
  } catch (e) {
    process.stderr.write(String(e && e.stack ? e.stack : e));
    process.exitCode = 1;
  }
});
`;

const MARKER = '@@LINT-RESULT@@';

export class LintCase {
  private result: LintMessage[] | undefined;
  constructor(
    readonly cwd: string,
    readonly file: string,
    readonly code: string,
  ) {}

  /** @internal */
  settle(messages: LintMessage[]): void {
    this.result = messages;
  }

  /**
   * The messages of one rule (or all, with no argument). A fatal message (a parse error, a file outside the TS
   * project, a file no config matches) throws, so it can never read as "the guard did not fire".
   */
  messages(ruleId?: string): string[] {
    if (!this.result) throw new Error(`not linted yet: ${this.file} (call run() in beforeAll)`);
    const fatal = this.result.filter((m) => m.fatal || m.ruleId === null).map((m) => `fatal: ${m.message}`);
    if (fatal.length > 0) throw new Error(`ESLint could not lint ${this.file}: ${fatal.join('; ')}`);
    return this.result.filter((m) => ruleId === undefined || m.ruleId === ruleId).map((m) => m.message);
  }
}

export class LintBatch {
  private readonly cases: LintCase[] = [];
  /** The ESLint version each package directory ran, for the record. */
  readonly versions = new Map<string, string>();

  add(cwd: string, file: string, code: string): LintCase {
    const c = new LintCase(cwd, file, code);
    this.cases.push(c);
    return c;
  }

  /** One child per package directory, one after another (side by side they starve the other jest workers). */
  async run(): Promise<void> {
    const byCwd = new Map<string, LintCase[]>();
    for (const c of this.cases) byCwd.set(c.cwd, [...(byCwd.get(c.cwd) ?? []), c]);
    for (const [cwd, cases] of byCwd) {
      const { eslint, out } = await lintInChild(cwd, cases.map(({ file, code }) => ({ file, code })));
      this.versions.set(cwd, eslint);
      // A short answer must never read as "no findings" for the cases it left out.
      if (!Array.isArray(out) || out.length !== cases.length) {
        throw new Error(`ESLint child in ${cwd} answered ${Array.isArray(out) ? out.length : 'no'} results for ${cases.length} cases`);
      }
      cases.forEach((c, i) => {
        const messages = out[i];
        if (!Array.isArray(messages)) throw new Error(`ESLint child in ${cwd} gave no result for ${c.file} (case ${i})`);
        c.settle(messages);
      });
    }
  }
}

function lintInChild(
  cwd: string,
  cases: { file: string; code: string }[],
): Promise<{ eslint: string; out: LintMessage[][] }> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.execPath,
      ['-e', CHILD],
      { cwd, env: { ...process.env, TSESTREE_SINGLE_RUN: 'false' }, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const at = stdout.lastIndexOf(MARKER);
        if (error || at < 0) {
          reject(new Error(`ESLint child failed in ${path.relative(process.cwd(), cwd) || cwd}: ${error?.message ?? ''}\n${stderr}`));
          return;
        }
        resolve(JSON.parse(stdout.slice(at + MARKER.length)) as { eslint: string; out: LintMessage[][] });
      },
    );
    // A child that dies before reading its input makes the write fail (EPIPE): a rejection, not an uncaught error.
    child.stdin?.on('error', (e) => reject(new Error(`ESLint child in ${cwd}: writing its input failed: ${e.message}`)));
    child.stdin?.end(JSON.stringify(cases));
  });
}
