#!/usr/bin/env node
/* eslint-disable no-console -- a command-line tool that prints its results */
/* global localStorage -- set inside the page, through Playwright */
// Mobile Lighthouse on the signed-out landing / and /ar, on /login and on / signed in as MANAGEMENT (checklist 03
// "Lighthouse mobile on login and dashboard"). M12 Task 14. Run by hand, never in CI; reports go to out/evidence/m12-lighthouse/ (git-ignored).
//
// Usage, from the repo root, with the local stack up (the same two servers playwright.config.ts starts):
//   1. API on the TEST database:  pnpm --filter @raseed/api build, then `node dist/main.js` in apps/api with
//      DATABASE_URL (and the other four URLs) set from their TEST_* values, NODE_ENV=test and the raised auth rate
//      limits from playwright.config.ts.
//   2. Web: NODE_ENV=production pnpm --filter @raseed/web build && pnpm --filter @raseed/web preview
//   3. node scripts/perf/lighthouse.mjs
//
// How the signed-in run works. Lighthouse's user-flow API needs the lighthouse and puppeteer packages, which the
// repo does not install (Lighthouse runs through npx only). Instead Playwright launches Chromium with a remote
// debugging port, signs in through the login form (the scripted login), and the Lighthouse CLI attaches to that
// browser with --port. Lighthouse opens / in a new tab of the same profile; it resets the origin's storage (service
// worker, caches, IndexedDB, local storage) but not cookies, so the app boots cold and restores the session from the
// refresh cookie, as a returning user's first load after a release does. The run is checked to have reached the
// dashboard (refresh and /dashboard answered 200), otherwise it would be measuring the public landing page.
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { EVIDENCE, WEB, assertLocal, assertTestDatabase, loadEnv, seed, signIn } from './stack.mjs';

const LIGHTHOUSE = 'lighthouse@12.8.2';
const PORT = 9333;
const OUT = `${EVIDENCE}/m12-lighthouse`;

async function lighthouse(url, name) {
  assertLocal(url);
  const base = join(OUT, name);
  // One command line through the shell, which Windows needs for npx. Every value is ours, with no spaces except the
  // quoted output path. Default form factor is mobile with simulated throttling (Moto G Power, slow 4G, 4x CPU).
  const command = [
    'npx', '--yes', LIGHTHOUSE, url,
    `--port=${PORT}`,
    '--only-categories=performance,accessibility,best-practices,seo',
    '--output=json', '--output=html',
    `--output-path="${base}"`,
    '--quiet',
  ].join(' ');
  // Asynchronous on purpose: Playwright talks to this browser over a pipe, and a synchronous child process would stop
  // Node from reading it, so the browser (and Lighthouse attached to it) would stall.
  console.error(`lighthouse: ${name} ...`);
  await promisify(exec)(command, { timeout: 300_000, maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(readFileSync(`${base}.report.json`, 'utf8'));
}

function summary(name, report) {
  const a = report.audits;
  const ms = (id) => Math.round(a[id].numericValue);
  return {
    name,
    url: report.finalDisplayedUrl,
    performance: Math.round(report.categories.performance.score * 100),
    accessibility: Math.round(report.categories.accessibility.score * 100),
    bestPractices: Math.round(report.categories['best-practices'].score * 100),
    seo: Math.round(report.categories.seo.score * 100),
    fcpMs: ms('first-contentful-paint'),
    lcpMs: ms('largest-contentful-paint'),
    tbtMs: ms('total-blocking-time'),
    cls: Number(a['cumulative-layout-shift'].numericValue.toFixed(3)),
    speedIndexMs: ms('speed-index'),
    lcpElement: a['largest-contentful-paint-element']?.details?.items?.[0]?.items?.[0]?.node?.nodeLabel ?? null,
    lighthouse: report.lighthouseVersion,
    throttling: report.configSettings.throttlingMethod,
    formFactor: report.configSettings.formFactor,
  };
}

/** The signed-in run must have restored the session and loaded the dashboard, not the public landing page. */
function assertDashboard(report) {
  const requests = report.audits['network-requests'].details.items;
  const answered = (path) => requests.some((r) => r.url.startsWith(`${WEB}/api${path}`) && r.statusCode === 200);
  if (!answered('/auth/refresh') || !answered('/dashboard')) {
    throw new Error('the / run did not restore the session and load /dashboard; it measured the landing page instead');
  }
}

async function main() {
  loadEnv();
  await assertTestDatabase();
  mkdirSync(OUT, { recursive: true });
  console.error('seeding ...');
  const seeded = await seed('lighthouse');

  const profile = mkdtempSync(join(tmpdir(), 'raseed-lh-'));
  const context = await chromium.launchPersistentContext(profile, {
    // The full Chromium in new headless mode (what Lighthouse expects), not Playwright's chrome-headless-shell.
    channel: 'chromium',
    headless: true,
    args: [`--remote-debugging-port=${PORT}`],
  });
  const results = [];
  try {
    // M19 T3 (D-179, checklist 23): the signed-out landing first, before the scripted login, so its SEO score is on record.
    results.push(summary('landing (signed out)', await lighthouse(`${WEB}/`, 'landing')));
    results.push(summary('landing in Arabic (signed out)', await lighthouse(`${WEB}/ar`, 'landing-ar')));
    // Opening /ar stored Arabic as this browser's language; the sign-in below looks for English labels.
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(`${WEB}/login`);
    await page.evaluate(() => localStorage.setItem('raseed.locale', 'en'));
    results.push(summary('login', await lighthouse(`${WEB}/login`, 'login')));
    await signIn(page, seeded.founder, 'Dashboard');
    const dashboard = await lighthouse(`${WEB}/`, 'dashboard-management');
    assertDashboard(dashboard);
    results.push(summary('dashboard (MANAGEMENT)', dashboard));
  } finally {
    await context.close();
  }
  writeFileSync(join(OUT, 'summary.json'), `${JSON.stringify(results, null, 2)}\n`);
  console.table(results.map(({ lcpElement: _e, ...rest }) => rest));
  console.log(`Reports: ${OUT}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
