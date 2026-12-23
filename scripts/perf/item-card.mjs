#!/usr/bin/env node
/* eslint-disable no-console -- a command-line tool that prints its results */
/* global window, document, requestAnimationFrame -- the callbacks below run inside the page, through Playwright */
// The item card on a ledger of 10,000 movements (checklist 03, M28): time to the first page of rows, time for each
// Load more until its rows are painted, and the slowest frame while scrolling what is loaded. Run by hand, never in CI;
// output goes to out/evidence/m28-item-card/ (git-ignored).
//
// Usage, from the repo root:
//   1. pnpm --filter @raseed/api seed:large        (the TEST database; prints the company and its sign-in email)
//   2. the local stack up (see scripts/perf/lighthouse.mjs for the two servers)
//   3. node scripts/perf/item-card.mjs <email> [pages of Load more, default 19: 1,000 rows]
//
// A phone-sized Chromium with the CPU slowed 4x through CDP; the network is the local machine's. LT-00000 is the
// builder's hot item (apps/api/test/perf/large-tenant.ts): one ledger with a fifth of the tenant's movements.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { API, EVIDENCE, WEB, assertTestDatabase, loadEnv, signIn } from './stack.mjs';

const OUT = `${EVIDENCE}/m28-item-card`;
const CPU_SLOWDOWN = 4;
const HOT_CODE = 'LT-00000';
const PASSWORD = 'correct horse battery'; // apps/api/test/helpers/tenants.ts
const email = process.argv[2];
const PAGES = Number(process.argv[3] ?? 19);

const ROWS = 'main [data-testid="running-qty"]';
const round = (n) => Math.round(n * 10) / 10;
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

/** Runs `act`, then waits until more than `before` rows are in the document and the next frame is out. */
async function timed(page, before, act) {
  const start = await page.evaluate(() => performance.now());
  await act();
  const end = await page.evaluate(([selector, count]) => new Promise((resolve) => {
    const look = () => (document.querySelectorAll(selector).length > count
      ? requestAnimationFrame(() => resolve(performance.now()))
      : requestAnimationFrame(look));
    look();
  }), [ROWS, before]);
  return round(end - start);
}

async function main() {
  if (!email || !Number.isInteger(PAGES) || PAGES < 0) throw new Error('usage: node scripts/perf/item-card.mjs <email> [pages]');
  loadEnv();
  await assertTestDatabase();
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 412, height: 839 }, locale: 'en' })).newPage();
    const answer = page.waitForResponse((r) => r.url().endsWith('/api/auth/login') && r.ok());
    await signIn(page, { email, password: PASSWORD }, 'Dashboard');
    const { accessToken } = await (await answer).json();
    const found = await (await fetch(`${API}/catalog/items?q=${HOT_CODE}`, { headers: { authorization: `Bearer ${accessToken}` } })).json();
    const item = found.items?.find((i) => i.code === HOT_CODE);
    if (!item) throw new Error(`${email} has no item ${HOT_CODE}; use the email seed:large printed`);

    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });

    // Three cold loads of the card's address; performance.now() then counts from the navigation itself.
    const firstPageMs = [];
    for (let i = 0; i < 3; i += 1) {
      await page.goto(`${WEB}/items/${item.id}/card`, { waitUntil: 'commit' });
      await page.locator(ROWS).first().waitFor({ timeout: 60_000 });
      firstPageMs.push(round(await page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => resolve(performance.now())); }))));
    }
    const loadMoreMs = [];
    const more = page.getByRole('button', { name: 'Load more', exact: true });
    for (let i = 0; i < PAGES; i += 1) {
      loadMoreMs.push(await timed(page, await page.locator(ROWS).count(), () => more.click()));
    }
    const rows = await page.locator(ROWS).count();
    const frames = await page.evaluate(() => new Promise((resolve) => {
      const gaps = [];
      let last = performance.now();
      window.scrollTo(0, 0);
      const step = (now) => {
        gaps.push(now - last);
        last = now;
        window.scrollBy(0, window.innerHeight);
        if (gaps.length < 120 && window.scrollY + window.innerHeight < document.documentElement.scrollHeight - 1) requestAnimationFrame(step);
        else resolve(gaps.slice(1));
      };
      requestAnimationFrame(step);
    }));
    const result = {
      movements: 'hot ledger of seed:large', cpuSlowdown: CPU_SLOWDOWN, viewport: '412x839', firstPageMs,
      loadMoreMs, loadMoreMedianMs: loadMoreMs.length ? median(loadMoreMs) : null, loadMoreMaxMs: loadMoreMs.length ? Math.max(...loadMoreMs) : null,
      rowsShown: rows, scrollFrames: frames.length, scrollMedianFrameMs: round(median(frames)), scrollSlowestFrameMs: round(Math.max(...frames)),
    };
    writeFileSync(join(OUT, 'summary.json'), `${JSON.stringify(result, null, 2)}\n`);
    console.log(result);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
