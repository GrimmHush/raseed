#!/usr/bin/env node
/* eslint-disable no-console -- a command-line tool that prints its results */
/* global window -- instrument() and the step marks run inside the page, through Playwright */
// INP of movement entry and the item picker at 4x CPU slowdown (checklist 03 "INP under 200ms on movement entry and
// item picker" and "performance trace of movement entry on CPU 4x slowdown; report INP"). M12 Task 14. Run by hand,
// never in CI; output goes to out/evidence/m12-inp/ (git-ignored).
//
// Usage, from the repo root, with the local stack up (see scripts/perf/lighthouse.mjs for the two servers):
//   node scripts/perf/inp-trace.mjs [rounds]        (default 3 rounds)
//
// What it does. A seeded storekeeper signs in through the form and lands on Record (D-100). Playwright Chromium on a
// phone-sized viewport then throttles the CPU 4x through CDP Emulation.setCPUThrottlingRate and records issues the way
// a storekeeper does: choose Issue in the type group, search the picker by code (typed key by key), pick the result,
// type the quantity, record, then Record another. Later rounds pick the item from the recent items list.
//
// How INP is measured. The content of web-vitals' attribution build (dist/web-vitals.attribution.iife.js) is added with
// addInitScript (CDP), so nothing is added as an inline <script> and the page's CSP (script-src 'self') still holds.
// onINP(..., { reportAllChanges: true }) reports through an exposed binding. A PerformanceObserver on Event Timing
// entries (durationThreshold 16) also records every interaction, tagged with the step that caused it, so the slowest
// step is named and not only the page-level number. A Chromium trace (open it in DevTools > Performance) is saved too.
// If web-vitals reports nothing, INP is "not measured", never 0.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { chromium } from '@playwright/test';
import { EVIDENCE, assertTestDatabase, loadEnv, seed, signIn } from './stack.mjs';

const OUT = `${EVIDENCE}/m12-inp`;
const CPU_SLOWDOWN = 4;
const INP_TARGET_MS = 200;
const ROUNDS = Number(process.argv[2] ?? 3);
// The package exports only its module builds; the IIFE file sits next to them in dist/.
const WEB_VITALS = join(dirname(createRequire(import.meta.url).resolve('web-vitals/attribution')), 'web-vitals.attribution.iife.js');

/** Runs in the page before any app script: Event Timing entries and web-vitals INP, both sent out through bindings. */
function instrument() {
  window.__marks = [];
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      if (!e.interactionId) continue;
      window.__perfEvent({ name: e.name, interactionId: e.interactionId, start: e.startTime, duration: e.duration,
        processing: e.processingEnd - e.processingStart, inputDelay: e.processingStart - e.startTime });
    }
  }).observe({ type: 'event', durationThreshold: 16, buffered: true });
  // web-vitals is a classic script injected just before this one, as window.webVitals.
  window.webVitals.onINP((metric) => {
    const a = metric.attribution ?? {};
    window.__inp({ value: metric.value, rating: metric.rating, target: a.interactionTarget ?? null,
      type: a.interactionType ?? null, inputDelay: a.inputDelay, processing: a.processingDuration,
      presentation: a.presentationDelay });
  }, { reportAllChanges: true });
}

async function main() {
  loadEnv();
  await assertTestDatabase();
  mkdirSync(OUT, { recursive: true });
  console.error('seeding ...');
  const seeded = await seed('inp');
  const item = seeded.item;

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625 });
  const inp = [];
  const events = [];
  await context.exposeBinding('__inp', (_source, value) => { inp.push(value); });
  await context.exposeBinding('__perfEvent', (_source, value) => { events.push(value); });
  // Playwright runs an init script inside a function, so the IIFE's top-level `var webVitals` would stay local:
  // publish it on window. It is still the package's own file, added through CDP, not an inline <script>.
  await context.addInitScript({ content: `${readFileSync(WEB_VITALS, 'utf8')}\nwindow.webVitals = webVitals;` });
  await context.addInitScript(instrument);
  const page = await context.newPage();
  const cspViolations = [];
  page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) cspViolations.push(m.text()); });

  try {
    await signIn(page, seeded.storekeeper, 'Record movement');
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });
    await browser.startTracing(page, { path: join(OUT, 'movement-entry-trace.json'), screenshots: true });

    const step = (name) => page.evaluate((n) => window.__marks.push([n, performance.now()]), name);
    for (let round = 1; round <= ROUNDS; round += 1) {
      await step(`r${round}: type Issue`);
      await page.getByRole('radio', { name: 'Issue', exact: true }).click();
      const box = page.locator('#movement-item');
      if (round === 1) {
        await step(`r${round}: focus picker`);
        await box.click();
        await step(`r${round}: type code`);
        await box.pressSequentially(item.code, { delay: 120 });
        await step(`r${round}: pick result`);
        await page.getByRole('option', { name: new RegExp(item.code) }).first().click();
      } else {
        await step(`r${round}: focus picker (recents)`);
        await box.click();
        await step(`r${round}: pick recent`);
        await page.getByRole('option', { name: new RegExp(item.code) }).first().click();
      }
      await step(`r${round}: type qty`);
      await page.locator('#movement-qty').click();
      await page.keyboard.type('1', { delay: 120 });
      await step(`r${round}: record`);
      await page.getByRole('button', { name: 'Record movement', exact: true }).click();
      await page.getByRole('button', { name: 'Record another', exact: true }).waitFor({ timeout: 30_000 });
      // The new balance arrives after a re-read; let it settle before the next interaction.
      await page.waitForTimeout(1000);
      await step(`r${round}: record another`);
      await page.getByRole('button', { name: 'Record another', exact: true }).click();
      await page.locator('#movement-item').waitFor();
    }
    await page.waitForTimeout(1500);
    const marks = await page.evaluate(() => window.__marks);
    await browser.stopTracing();

    // One row per interaction: the longest Event Timing entry of each interactionId, tagged with its step.
    const byInteraction = new Map();
    for (const e of events) {
      const prev = byInteraction.get(e.interactionId);
      if (!prev || e.duration > prev.duration) byInteraction.set(e.interactionId, e);
    }
    const stepOf = (t) => marks.filter(([, at]) => at <= t).at(-1)?.[0] ?? '(before the first step)';
    const interactions = [...byInteraction.values()]
      .map((e) => ({ step: stepOf(e.start), event: e.name, durationMs: Math.round(e.duration),
        inputDelayMs: Math.round(e.inputDelay), processingMs: Math.round(e.processing) }))
      .sort((a, b) => b.durationMs - a.durationMs);
    const final = inp.at(-1) ?? null;
    const result = {
      cpuSlowdown: CPU_SLOWDOWN,
      viewport: '412x915',
      rounds: ROUNDS,
      inpMs: final ? Math.round(final.value) : 'not measured',
      rating: final?.rating ?? null,
      overTarget: final ? final.value > INP_TARGET_MS : null,
      attribution: final,
      slowestInteractions: interactions.slice(0, 10),
      interactionsOver16ms: interactions.length,
      cspViolations,
    };
    writeFileSync(join(OUT, 'inp.json'), `${JSON.stringify(result, null, 2)}\n`);
    console.log(`INP ${result.inpMs} ms (${result.rating ?? 'n/a'}) at ${CPU_SLOWDOWN}x CPU, target ${INP_TARGET_MS} ms`);
    console.table(result.slowestInteractions);
    if (cspViolations.length) console.log('CSP violations:', cspViolations);
    console.log(`Output: ${OUT}`);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
