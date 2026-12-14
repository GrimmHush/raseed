import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { HttpStatus } from '@nestjs/common';
import { ERROR_CODES, ERROR_HTTP_STATUS, type ErrorCode } from '@raseed/shared';
import { HTTP_STATUS_TO_CODE } from './all-exceptions.filter';

/**
 * M15 (C10, D-127): every (code, status) pair a throw site in apps/api/src can answer is in ERROR_HTTP_STATUS. Static:
 * it reads the source, so a pair no test exercises is still checked. A throw site it cannot read (the code or the
 * status is not a literal) fails the test unless it is one of the wrappers below, whose own call sites are read
 * instead; so a new dynamic site cannot slip past unread.
 */

const SRC = join(__dirname, '..', '..');
const rel = (file: string) => relative(SRC, file).replace(/\\/g, '/');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(path);
    return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') && !e.name.endsWith('.d.ts') ? [path] : [];
  });
}

/** The text of a call's arguments, split at top-level commas, from the index just after its opening parenthesis. */
export function callArgs(source: string, open: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let current = '';
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i]!;
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) {
        if (current.trim() !== '' || args.length > 0) args.push(current.trim());
        return args;
      }
      depth -= 1;
    }
    if (ch === ',' && depth === 0) {
      args.push(current.trim());
      current = '';
    } else current += ch;
  }
  throw new Error('unbalanced call');
}

/** Every ERROR_CODES.X an expression names: one for a literal, both arms of a ternary. Empty for anything else. */
function codesIn(expr: string): ErrorCode[] {
  if (!/^[\s\w.'"=!?:()]*$/.test(expr)) return [];
  const refs = [...expr.matchAll(/\bERROR_CODES\.([A-Z][A-Z0-9_]*)\b/g)].map((m) => m[1] as ErrorCode);
  // Anything that is not a code reference must be a condition around them, never a bare identifier passed through.
  const rest = expr.replace(/\bERROR_CODES\.[A-Z][A-Z0-9_]*\b/g, '');
  if (refs.length === 0 || (refs.length === 1 && rest.trim() !== '')) return [];
  return refs;
}

function statusIn(expr: string): number | undefined {
  const named = /^HttpStatus\.([A-Z_]+)$/.exec(expr);
  if (named) return (HttpStatus as unknown as Record<string, number>)[named[1]!];
  return /^\d{3}$/.test(expr) ? Number(expr) : undefined;
}

/**
 * Local helpers that pass a code parameter through to a DomainException. Their inner site is not read (its code is a
 * parameter); their call sites `name(ERROR_CODES.X` in the same file are, at the status the helper sets.
 */
const WRAPPERS: { file: string; site: string; name: string; status: number }[] = [
  // signup's unique-violation translation: taken(ERROR_CODES.EMAIL_TAKEN | PHONE_TAKEN).
  { file: 'auth/auth.service.ts', site: 'DomainException.conflict(code)', name: 'taken', status: HttpStatus.CONFLICT },
  // the import workbook reader's 422s.
  { file: 'imports/workbook/read-workbook.ts', site: 'new DomainException(code, HttpStatus.UNPROCESSABLE_ENTITY, details)', name: 'unprocessable', status: HttpStatus.UNPROCESSABLE_ENTITY },
];
/** Where the helpers themselves are defined: their code is a parameter, and every call of theirs is read. */
const HELPER_FILE = 'common/errors/domain.exception.ts';
const HELPER_STATUS: Record<string, number> = {
  conflict: HttpStatus.CONFLICT,
  unauthenticated: HttpStatus.UNAUTHORIZED,
  forbidden: HttpStatus.FORBIDDEN,
  notFound: HttpStatus.NOT_FOUND,
};

interface Pair { code: ErrorCode; status: number; at: string }

/** Every (code, status) pair a throw site answers, and every site that could not be read. */
export function scan(files: { file: string; source: string }[]): { pairs: Pair[]; unread: string[] } {
  const pairs: Pair[] = [];
  const unread: string[] = [];
  for (const { file, source } of files) {
    if (file === HELPER_FILE) continue;
    const lineOf = (i: number) => `${file}:${source.slice(0, i).split('\n').length}`;
    const sub = /extends DomainException\b/.test(source);
    const sites = /\b(new DomainException|DomainException\.(conflict|unauthenticated|forbidden|notFound)|super)\(/g;
    for (const m of source.matchAll(sites)) {
      if (m[1] === 'super' && !sub) continue;
      const at = lineOf(m.index);
      const args = callArgs(source, m.index + m[0].length);
      const text = `${m[0]}${args.join(', ')})`.replace(/\s+/g, ' ');
      if (WRAPPERS.some((w) => w.file === file && w.site === text)) continue;
      const helper = m[2];
      if (helper === 'notFound' || helper === 'forbidden') {
        pairs.push({ code: helper === 'notFound' ? ERROR_CODES.NOT_FOUND : ERROR_CODES.FORBIDDEN, status: HELPER_STATUS[helper]!, at });
        continue;
      }
      if (helper === 'unauthenticated' && (args[0] ?? '') === '') {
        pairs.push({ code: ERROR_CODES.UNAUTHENTICATED, status: HttpStatus.UNAUTHORIZED, at });
        continue;
      }
      const codes = codesIn(args[0] ?? '');
      const status = helper ? HELPER_STATUS[helper] : statusIn(args[1] ?? '');
      if (codes.length === 0 || status === undefined) unread.push(`${at} ${text}`);
      else for (const code of codes) pairs.push({ code, status, at });
    }
    for (const w of WRAPPERS.filter((x) => x.file === file)) {
      for (const m of source.matchAll(new RegExp(`\\b${w.name}\\(`, 'g'))) {
        const args = callArgs(source, m.index + m[0].length);
        // The helper's own definition (`const unprocessable = (code: ...`) is not a call site.
        if (/^code\b/.test(args[0] ?? '')) continue;
        const codes = codesIn(args[0] ?? '');
        if (codes.length === 0) unread.push(`${lineOf(m.index)} ${w.name}(${args.join(', ')})`);
        for (const code of codes) pairs.push({ code, status: w.status, at: lineOf(m.index) });
      }
    }
  }
  return { pairs, unread };
}

const missingFromMap = (pairs: Pair[]) =>
  pairs.filter((p) => !ERROR_HTTP_STATUS[p.code]?.includes(p.status)).map((p) => `${p.at} ${p.code} ${p.status}`);

/**
 * Exceptions other than DomainException that may be constructed, with why. Each must be a DomainException subclass in
 * that file (checked), so its code and status come from a `super(...)` site the scan above reads.
 */
const OTHER_EXCEPTIONS: Record<string, { file: string; why: string }> = {
  AccountLockedException: { file: 'auth/account-lock.service.ts', why: 'a DomainException subclass: super(RATE_LIMITED, 429), read above' },
};

/** Every `new XException(` that is neither DomainException nor an allowlisted DomainException subclass. */
export function otherExceptions(files: { file: string; source: string }[]): string[] {
  const out: string[] = [];
  for (const { file, source } of files) {
    for (const m of source.matchAll(/\bnew ([A-Z]\w*Exception)\(/g)) {
      const name = m[1]!;
      if (name === 'DomainException') continue;
      const allowed = OTHER_EXCEPTIONS[name];
      const subclass = new RegExp(`class ${name} extends DomainException\\b`).test(source);
      if (allowed?.file === file && subclass) continue;
      out.push(`${file}:${source.slice(0, m.index).split('\n').length} new ${name}(`);
    }
  }
  return out;
}

describe('ERROR_HTTP_STATUS against the source (C10, D-127)', () => {
  const files = sourceFiles(SRC).map((path) => ({ file: rel(path), source: readFileSync(path, 'utf8') }));
  const { pairs, unread } = scan(files);

  it("every DomainException throw site's status is in ERROR_HTTP_STATUS", () => {
    expect(unread).toEqual([]);
    expect(missingFromMap(pairs)).toEqual([]);
    // Positive control: the scan reads the codebase (about 290 sites at M15), not an empty or mis-rooted tree.
    expect(pairs.length).toBeGreaterThan(250);
    expect(new Set(pairs.map((p) => p.code)).size).toBeGreaterThan(90);
  });

  it("every status the filter maps a non-domain exception to is in ERROR_HTTP_STATUS", () => {
    const filterPairs = Object.entries(HTTP_STATUS_TO_CODE).map(([status, code]) => ({ code: code!, status: Number(status), at: 'HTTP_STATUS_TO_CODE' }));
    expect(filterPairs.length).toBeGreaterThan(5);
    // And the filter's literal answers: a body past its parser limit, and anything unexpected; and body-parser's 415 (an
    // unreadable charset or Content-Encoding), which the http-errors branch keeps as VALIDATION_FAILED.
    filterPairs.push({ code: ERROR_CODES.VALIDATION_FAILED, status: 415, at: 'filter (http-errors 415)' });
    filterPairs.push({ code: ERROR_CODES.REQUEST_TOO_LARGE, status: 413, at: 'filter' }, { code: ERROR_CODES.INTERNAL, status: 500, at: 'filter' });
    expect(missingFromMap(filterPairs)).toEqual([]);
  });

  // A built-in (ConflictException, ...) or a hand-rolled HttpException carries no code: the filter renders it through
  // HTTP_STATUS_TO_CODE, as INTERNAL for any status that table does not name, a pair off the map no static check reads.
  it('no exception other than DomainException is constructed in apps/api/src', () => {
    expect(otherExceptions(files)).toEqual([]);
  });

  it('every wrapper is still where it is listed (a renamed one must not silently stop being read)', () => {
    for (const w of WRAPPERS) {
      const source = files.find((f) => f.file === w.file)?.source ?? '';
      expect(source.replace(/\s+/g, ' ')).toContain(w.site);
    }
  });

  it('every status in the map is an error status, listed once', () => {
    for (const [code, statuses] of Object.entries(ERROR_HTTP_STATUS)) {
      expect([code, new Set(statuses).size]).toEqual([code, statuses.length]);
      for (const s of statuses) expect([code, s >= 400 && s <= 599]).toEqual([code, true]);
    }
  });

  describe('the scanner itself', () => {
    const one = (source: string, file = 'x/y.service.ts') => scan([{ file, source }]);

    it('reads a literal site over several lines, a numeric status, the helpers and a ternary', () => {
      const { pairs: p, unread: u } = one(`
        throw new DomainException(
          ERROR_CODES.SEAT_LIMIT,
          HttpStatus.CONFLICT,
          { limit: 3 },
        );
        throw new DomainException(ERROR_CODES.VALIDATION_FAILED, 422, { fields: [] });
        throw DomainException.notFound('item');
        throw DomainException.unauthenticated();
        throw DomainException.unauthenticated(ERROR_CODES.SESSION_REPLACED);
        throw DomainException.conflict(kind === 'email' ? ERROR_CODES.EMAIL_TAKEN : ERROR_CODES.PHONE_TAKEN);
      `);
      expect(u).toEqual([]);
      expect(p.map((x) => `${x.code} ${x.status}`)).toEqual([
        'SEAT_LIMIT 409', 'VALIDATION_FAILED 422', 'NOT_FOUND 404', 'UNAUTHENTICATED 401', 'SESSION_REPLACED 401', 'EMAIL_TAKEN 409', 'PHONE_TAKEN 409',
      ]);
    });

    it('refuses a site whose code or status it cannot read', () => {
      expect(one('throw new DomainException(someCode, HttpStatus.CONFLICT);').unread).toHaveLength(1);
      expect(one('throw new DomainException(ERROR_CODES.SEAT_LIMIT, statusFor(x));').unread).toHaveLength(1);
      expect(one('throw DomainException.conflict(pick(ERROR_CODES.SEAT_LIMIT));').unread).toHaveLength(1);
    });

    it('reads super() only in a DomainException subclass', () => {
      expect(one('class A extends DomainException { constructor() { super(ERROR_CODES.RATE_LIMITED, HttpStatus.TOO_MANY_REQUESTS); } }').pairs)
        .toMatchObject([{ code: 'RATE_LIMITED', status: 429 }]);
      expect(one('class B extends Base { constructor() { super(x); } }').pairs).toEqual([]);
    });

    it('flags a built-in or unlisted exception, and lets a listed DomainException subclass through', () => {
      expect(otherExceptions([{ file: 'x/y.ts', source: 'throw new ConflictException();\nthrow new HttpException("x", 418);' }])).toEqual([
        'x/y.ts:1 new ConflictException(',
        'x/y.ts:2 new HttpException(',
      ]);
      const locked = 'class AccountLockedException extends DomainException {}\nthrow new AccountLockedException(true);';
      expect(otherExceptions([{ file: 'auth/account-lock.service.ts', source: locked }])).toEqual([]);
      // Listed, but in another file or not a DomainException subclass: flagged.
      expect(otherExceptions([{ file: 'other.ts', source: locked }])).toHaveLength(1);
      expect(otherExceptions([{ file: 'auth/account-lock.service.ts', source: 'throw new AccountLockedException(true);' }])).toHaveLength(1);
    });

    it('a pair outside the map is reported', () => {
      expect(missingFromMap(one('throw new DomainException(ERROR_CODES.SEAT_LIMIT, HttpStatus.FORBIDDEN);').pairs)).toEqual([
        'x/y.service.ts:1 SEAT_LIMIT 403',
      ]);
    });
  });
});
