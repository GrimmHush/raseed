import path from 'node:path';
import { LintBatch, type LintCase } from './helpers/lint-text';

/**
 * Characterization of the lint guards that protect an architectural boundary (M18 Task 1, D-164). Written and
 * proved on ESLint 8 (eslintrc) before the move to ESLint 9 flat config, and kept unchanged across it, so a guard
 * the migration silently dropped fails here. The float ban has its own file (valuation-lint.test.ts).
 *
 * Each guard is checked from the side it refuses AND the side it allows, through the REAL config of the package
 * `pnpm lint` runs it from, with the path of a real file (typescript-eslint's `parserOptions.project` needs one).
 * Messages are matched by rule id plus text, so another rule firing on the sample code cannot pass or fail a case.
 */
const REPO = path.resolve(__dirname, '../../..');
const API = path.join(REPO, 'apps/api');
const WEB = path.join(REPO, 'apps/web');
const SHARED = path.join(REPO, 'packages/shared');

const SYNTAX = 'no-restricted-syntax';
const PROPERTIES = 'no-restricted-properties';
const LITERALS = 'react/jsx-no-literals';
const IMPORTS = 'no-restricted-imports';

const AUTH_BAN = /CROSS-TENANT pre-authentication client/;
const PLATFORM_BAN = /CROSS-TENANT platform client/;

const READ_AUTH = 'export const f = (p: { unsafeCrossTenantAuth: unknown }): unknown => p.unsafeCrossTenantAuth;\n';
const READ_PLATFORM =
  'export const f = (p: { unsafeCrossTenantPlatform: unknown }): unknown => p.unsafeCrossTenantPlatform;\n';

/** The six shapes the cross-tenant selectors cover (eslint-shared.cjs, CROSS_TENANT_FIELDS comment), each on its own. */
const AUTH_SHAPES = [
  ['a member read', READ_AUTH],
  ['a computed string read', "export const f = (p: { unsafeCrossTenantAuth: unknown }): unknown => p['unsafeCrossTenantAuth'];\n"],
  ['a computed template read', 'export const f = (p: { unsafeCrossTenantAuth: unknown }): unknown => p[`unsafeCrossTenantAuth`];\n'],
  ['a destructure', 'export const f = ({ unsafeCrossTenantAuth }: { unsafeCrossTenantAuth: unknown }): unknown => unsafeCrossTenantAuth;\n'],
  ['a string-keyed destructure', "export const f = ({ 'unsafeCrossTenantAuth': db }: { unsafeCrossTenantAuth: unknown }): unknown => db;\n"],
  ['a template-keyed destructure', 'export const f = ({ [`unsafeCrossTenantAuth`]: db }: { unsafeCrossTenantAuth: unknown }): unknown => db;\n'],
] as const;

const HAS_OWN = "export const f = (o: object): boolean => Object.hasOwn(o, 'k');\n";
const HAS_OWN_BAN = /Object\.hasOwn \(Chrome 93\) is above the browser floor/;

const lints = new LintBatch();
const crossTenant = (cwd: string, file: string) => ({
  auth: lints.add(cwd, file, READ_AUTH),
  platform: lints.add(cwd, file, READ_PLATFORM),
});
const hits = (lint: LintCase, rule: string, re: RegExp): boolean => lint.messages(rule).some((m) => re.test(m));

// apps/api: each cross-tenant client's sole consumers, and an ordinary file as the control.
const authService = crossTenant(API, 'src/auth/auth.service.ts');
const throttlerStorage = crossTenant(API, 'src/auth/pg-throttler.storage.ts');
const platformDirectory = crossTenant(API, 'src/platform/platform-directory.service.ts');
const ordinaryApiFile = crossTenant(API, 'src/billing/pricing.ts');
const authShapes = AUTH_SHAPES.map(([name, code]) => [name, lints.add(API, 'src/billing/pricing.ts', code)] as const);

// apps/api: raw SQL in its string-building forms.
const RAW = [
  ['$queryRawUnsafe', "export const f = (p: { $queryRawUnsafe(q: string): unknown }): unknown => p.$queryRawUnsafe('SELECT 1');\n", /tagged template \$queryRaw/],
  ['$executeRawUnsafe', "export const f = (p: { $executeRawUnsafe(q: string): unknown }): unknown => p.$executeRawUnsafe('SELECT 1');\n", /tagged template \$executeRaw/],
  ['Prisma.raw', "declare const Prisma: { raw(q: string): unknown };\nexport const f = (): unknown => Prisma.raw('SELECT 1');\n", /Prisma\.raw splices text into SQL/],
] as const;
const rawInSrc = RAW.map(([name, code, re]) => [name, lints.add(API, 'src/billing/pricing.ts', code), re] as const);
const rawInTest = RAW.map(([name, code]) => [name, lints.add(API, 'test/append-only.e2e-spec.ts', code)] as const);

// apps/api: no controller imports PrismaService (M18 T5, D-169); the health probe and the job trigger are exempt.
const PRISMA_BAN = /A controller holds no Prisma client/;
const IMPORT_PRISMA = "import { PrismaService } from '../prisma/prisma.service';\nexport const f = (p: PrismaService): unknown => p;\n";
const IMPORT_PRISMA_TYPE = "import type { PrismaService } from '../prisma/prisma.service';\nexport const f = (p: PrismaService): unknown => p;\n";
const prismaInController = lints.add(API, 'src/billing/billing.controller.ts', IMPORT_PRISMA);
const prismaTypeInController = lints.add(API, 'src/me/me.controller.ts', IMPORT_PRISMA_TYPE);
// NodeNext compiles an explicit extension too, so the ban must not hang on the bare specifier.
const prismaJsInController = lints.add(API, 'src/public/public.controller.ts', IMPORT_PRISMA.replace("prisma.service'", "prisma.service.js'"));
const prismaInHealth = lints.add(API, 'src/health/health.controller.ts', IMPORT_PRISMA);
const prismaInJobs = lints.add(API, 'src/jobs/jobs.controller.ts', IMPORT_PRISMA);
const prismaInService = lints.add(API, 'src/billing/billing.service.ts', IMPORT_PRISMA);

// The browser floor, in the two packages whose code runs in the browser; their tests run in Node.
const hasOwnWebSrc = lints.add(WEB, 'src/lazyRoute.ts', HAS_OWN);
const hasOwnWebTest = lints.add(WEB, 'src/lazyRoute.test.ts', HAS_OWN);
const hasOwnSharedSrc = lints.add(SHARED, 'src/format.ts', HAS_OWN);
const hasOwnSharedTest = lints.add(SHARED, 'src/format.test.ts', HAS_OWN);

// Words in JSX text come from the locale files (checklist 06).
const jsxWord = lints.add(WEB, 'src/App.tsx', 'export const A = () => <p>Hello</p>;\n');
const jsxPunctuation = lints.add(WEB, 'src/App.tsx', 'export const A = () => <p>·</p>;\n');
const jsxProp = lints.add(WEB, 'src/App.tsx', 'export const A = () => <p aria-label="Hello" />;\n');
const jsxWordInTest = lints.add(WEB, 'src/App.test.tsx', 'export const A = () => <p>Hello</p>;\n');

// The offline store (Dexie) is reached only through src/offline (M19 T7).
const OFFLINE_BAN = /The offline store is reached only through src\/offline/;
const OFFLINE_RULE = '@typescript-eslint/no-restricted-imports';
const IMPORT_DEXIE = "import { liveQuery } from 'dexie';\nexport const f = liveQuery;\n";
const IMPORT_DB = "import { db } from '../offline/db';\nexport const f = db;\n";
const IMPORT_DB_TYPE = "import type { SyncIssue } from '../offline/db';\nexport const f = (i: SyncIssue): SyncIssue => i;\n";
const dexieInComponent = lints.add(WEB, 'src/components/AppNav.tsx', IMPORT_DEXIE);
const dbInAuth = lints.add(WEB, 'src/auth/deviceId.ts', IMPORT_DB);
const dbTypeInRoute = lints.add(WEB, 'src/routes/SyncIssues.tsx', IMPORT_DB_TYPE);
// M20 T4: the other spellings of the same module (an explicit extension, the index of a directory) are refused too.
const dbSpellings = ['../offline/db.ts', '../offline/db.js', '../offline/db/index', '@/offline/db.ts'].map(
  (spec) => [spec, lints.add(WEB, 'src/auth/deviceId.ts', IMPORT_DB.replace('../offline/db', spec))] as const,
);
const dbTypeTsInRoute = lints.add(WEB, 'src/routes/SyncIssues.tsx', IMPORT_DB_TYPE.replace('../offline/db', '../offline/db.ts'));
const dexieInOffline = lints.add(WEB, 'src/offline/cache.ts', IMPORT_DEXIE);
const dbInOffline = lints.add(WEB, 'src/offline/cache.ts', IMPORT_DB.replace('../offline/db', './db'));
const dexieInTest = lints.add(WEB, 'src/offline/session.test.ts', IMPORT_DEXIE);
const dbInAuthTest = lints.add(WEB, 'src/auth/AuthProvider.test.tsx', IMPORT_DB);
const dbInTestHelper = lints.add(WEB, 'src/test/offlineFixtures.tsx', IMPORT_DB);

// The root config lints e2e/ and the Playwright configs: a fixture importing PrismaService is a realistic thing to write.
const e2eFixture = crossTenant(REPO, 'e2e/fixtures.ts');
const playwrightConfig = crossTenant(REPO, 'playwright.config.ts');

beforeAll(() => lints.run(), 300_000);

describe('the cross-tenant clients are exempted per name, never per rule (D-003, D-055)', () => {
  it.each([
    ['src/auth/auth.service.ts', authService],
    ['src/auth/pg-throttler.storage.ts', throttlerStorage],
  ])('%s may read unsafeCrossTenantAuth but not unsafeCrossTenantPlatform', (_file, lint) => {
    expect(lint.auth.messages(SYNTAX)).toEqual([]);
    expect(hits(lint.platform, SYNTAX, PLATFORM_BAN)).toBe(true);
  });

  it('src/platform/platform-directory.service.ts may read unsafeCrossTenantPlatform but not unsafeCrossTenantAuth', () => {
    expect(platformDirectory.platform.messages(SYNTAX)).toEqual([]);
    expect(hits(platformDirectory.auth, SYNTAX, AUTH_BAN)).toBe(true);
  });

  it('an ordinary api file may read neither', () => {
    expect(hits(ordinaryApiFile.auth, SYNTAX, AUTH_BAN)).toBe(true);
    expect(hits(ordinaryApiFile.platform, SYNTAX, PLATFORM_BAN)).toBe(true);
  });

  it.each(authShapes)('refuses %s of the client', (_name, lint) => {
    expect(hits(lint, SYNTAX, AUTH_BAN)).toBe(true);
  });

  it.each([
    ['e2e/fixtures.ts', e2eFixture],
    ['playwright.config.ts', playwrightConfig],
  ])('the root lint refuses both clients in %s', (_file, lint) => {
    expect(hits(lint.auth, SYNTAX, AUTH_BAN)).toBe(true);
    expect(hits(lint.platform, SYNTAX, PLATFORM_BAN)).toBe(true);
  });
});

describe('raw SQL in apps/api/src is the tagged-template form only (checklist 10 item 6)', () => {
  it.each(rawInSrc)('refuses %s under src', (_name, lint, re) => {
    expect(hits(lint, PROPERTIES, re)).toBe(true);
  });

  it.each(rawInTest)('allows %s under test (append-only.e2e-spec.ts uses it on purpose)', (_name, lint) => {
    expect(lint.messages(PROPERTIES)).toEqual([]);
  });
});

describe('no controller imports PrismaService: data access lives in services (M18 T5, D-169)', () => {
  it('refuses the import in a controller, value or type-only', () => {
    expect(hits(prismaInController, IMPORTS, PRISMA_BAN)).toBe(true);
    expect(hits(prismaTypeInController, IMPORTS, PRISMA_BAN)).toBe(true);
  });

  it('refuses it with an explicit .js extension', () => {
    expect(hits(prismaJsInController, IMPORTS, PRISMA_BAN)).toBe(true);
  });

  it('allows it in health.controller.ts and jobs.controller.ts, and in a service', () => {
    expect(prismaInHealth.messages(IMPORTS)).toEqual([]);
    expect(prismaInJobs.messages(IMPORTS)).toEqual([]);
    expect(prismaInService.messages(IMPORTS)).toEqual([]);
  });
});

describe('the browser floor (D-102)', () => {
  it('refuses Object.hasOwn in apps/web/src and packages/shared/src', () => {
    expect(hits(hasOwnWebSrc, PROPERTIES, HAS_OWN_BAN)).toBe(true);
    expect(hits(hasOwnSharedSrc, PROPERTIES, HAS_OWN_BAN)).toBe(true);
  });

  it('allows it in their *.test.ts files, which run in Node', () => {
    expect(hasOwnWebTest.messages(PROPERTIES)).toEqual([]);
    expect(hasOwnSharedTest.messages(PROPERTIES)).toEqual([]);
  });
});

describe('the offline store is reached only through src/offline (M19)', () => {
  it('refuses dexie, and a value import of offline/db, outside src/offline', () => {
    expect(hits(dexieInComponent, OFFLINE_RULE, OFFLINE_BAN)).toBe(true);
    expect(hits(dbInAuth, OFFLINE_RULE, OFFLINE_BAN)).toBe(true);
  });

  it('refuses a value import of offline/db.ts, offline/db.js and offline/db/index too', () => {
    expect(dbSpellings.map(([spec, lint]) => [spec, hits(lint, OFFLINE_RULE, OFFLINE_BAN)])).toEqual(dbSpellings.map(([spec]) => [spec, true]));
  });

  it('allows a type import of offline/db', () => {
    expect(dbTypeInRoute.messages(OFFLINE_RULE)).toEqual([]);
    expect(dbTypeTsInRoute.messages(OFFLINE_RULE)).toEqual([]);
  });

  it('allows both inside src/offline, in test files and in src/test helpers', () => {
    expect(dexieInOffline.messages(OFFLINE_RULE)).toEqual([]);
    expect(dbInOffline.messages(OFFLINE_RULE)).toEqual([]);
    expect(dexieInTest.messages(OFFLINE_RULE)).toEqual([]);
    expect(dbInAuthTest.messages(OFFLINE_RULE)).toEqual([]);
    expect(dbInTestHelper.messages(OFFLINE_RULE)).toEqual([]);
  });
});

describe('no bare words in JSX text (checklist 06)', () => {
  it('refuses a word as JSX text in apps/web/src', () => {
    expect(jsxWord.messages(LITERALS)).toHaveLength(1);
  });

  it('allows the listed punctuation, any prop, and test files', () => {
    expect(jsxPunctuation.messages(LITERALS)).toEqual([]);
    expect(jsxProp.messages(LITERALS)).toEqual([]);
    expect(jsxWordInTest.messages(LITERALS)).toEqual([]);
  });
});
