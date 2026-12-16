#!/usr/bin/env node
/* eslint-disable no-console -- a command-line tool that prints its results */
// Request rate, error % and latency percentiles per route, read from the API's pino request log
// (M16 Task 10, audit-16 L18, Ruling M16-k: metrics come from logs; there is no /metrics endpoint and no
// paid metrics service). Run by hand, never in CI.
//
// Usage:  node scripts/perf/log-latency-report.mjs [--help] [--min-count N] [file ...]
// With no file it reads standard input, so a log export can be piped in.
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

export const HELP = `Request rate, error % and p50/p95/p99 latency per route, from exported API logs.

Usage: node scripts/perf/log-latency-report.mjs [--min-count N] [file ...]
       railway logs --json --service api | node scripts/perf/log-latency-report.mjs

Input: the API's pino JSON lines (one request per line, message "request completed" or "request errored",
with method, route, statusCode and responseTime in ms). A line wrapped by the log export, a JSON object
whose "message" field holds the pino JSON as a string, is unwrapped. Lines that are not JSON, health
checks and every other log line (e.g. "sync batch") are ignored.

How to export from Railway: check with \`railway logs --json\` (add --service api, and the since/until
filters the installed CLI offers), redirect to a file, and pass the file here. The window is only as long
as the plan's log retention (docs/runbooks/monitoring.md).

Columns: route (METHOD + route template; "(unmatched)" is a request no route matched, e.g. a 404),
count, req/min over the window of the lines read, 4xx % and 5xx % of that route's requests, and
p50/p95/p99 of responseTime in ms (nearest rank). Error % is the 5xx column.
`;

const COMPLETED = new Set(['request completed', 'request errored']);

/** The pino line inside one input line, or null. Unwraps an export's {"message": "<pino json>"}. */
export function parseLine(raw) {
  const text = raw.trim();
  if (!text.startsWith('{')) return null;
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    return null;
  }
  if (obj === null || typeof obj !== 'object') return null;
  if (typeof obj.responseTime !== 'number' && typeof obj.message === 'string') return parseLine(obj.message);
  return obj;
}

/** A request line the report counts: a finished, non-health request with a status and a latency. */
export function toRequest(obj) {
  if (obj === null || !COMPLETED.has(obj.msg ?? obj.message)) return null;
  if (typeof obj.responseTime !== 'number' || typeof obj.statusCode !== 'number') return null;
  const path = typeof obj.path === 'string' ? obj.path : '';
  const route = typeof obj.route === 'string' ? obj.route : undefined;
  if ((route ?? path).startsWith('/health')) return null;
  const time = typeof obj.time === 'number' ? obj.time : typeof obj.time === 'string' ? Date.parse(obj.time) : NaN;
  return { key: `${obj.method ?? '?'} ${route ?? '(unmatched)'}`, status: obj.statusCode, ms: obj.responseTime, time };
}

/** Nearest-rank percentile of an ascending array. */
export function percentile(sorted, p) {
  if (sorted.length === 0) return NaN;
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

/** Group requests by route and compute the figures. Rows are sorted by count, busiest first. */
export function buildReport(requests) {
  const times = requests.map((r) => r.time).filter(Number.isFinite);
  const minutes = times.length > 1 ? (Math.max(...times) - Math.min(...times)) / 60_000 : 0;
  const groups = new Map();
  for (const r of requests) {
    const g = groups.get(r.key) ?? { key: r.key, ms: [], s4: 0, s5: 0 };
    g.ms.push(r.ms);
    if (r.status >= 500) g.s5 += 1;
    else if (r.status >= 400) g.s4 += 1;
    groups.set(r.key, g);
  }
  const rows = [...groups.values()].map((g) => {
    const sorted = g.ms.sort((a, b) => a - b);
    return {
      route: g.key,
      count: sorted.length,
      perMinute: minutes > 0 ? sorted.length / minutes : null,
      pct4xx: (100 * g.s4) / sorted.length,
      pct5xx: (100 * g.s5) / sorted.length,
      p50: percentile(sorted, 50),
      p95: percentile(sorted, 95),
      p99: percentile(sorted, 99),
    };
  });
  rows.sort((a, b) => b.count - a.count || a.route.localeCompare(b.route));
  return { total: requests.length, minutes, rows };
}

export function formatReport(report, { minCount = 1 } = {}) {
  const rows = report.rows.filter((r) => r.count >= minCount);
  const head = ['route', 'count', 'req/min', '4xx%', '5xx%', 'p50', 'p95', 'p99'];
  const cells = rows.map((r) => [
    r.route,
    String(r.count),
    r.perMinute === null ? '-' : r.perMinute.toFixed(2),
    r.pct4xx.toFixed(1),
    r.pct5xx.toFixed(1),
    String(r.p50),
    String(r.p95),
    String(r.p99),
  ]);
  const widths = head.map((h, i) => Math.max(h.length, ...cells.map((c) => c[i].length)));
  const line = (c) => c.map((v, i) => (i === 0 ? v.padEnd(widths[i]) : v.padStart(widths[i]))).join('  ');
  return [
    `${report.total} requests over ${report.minutes.toFixed(1)} min (latency in ms)`,
    line(head),
    ...cells.map(line),
  ].join('\n');
}

async function readRequests(files) {
  const requests = [];
  const sources = files.length > 0 ? files.map((f) => createReadStream(f)) : [process.stdin];
  for (const source of sources) {
    for await (const raw of createInterface({ input: source, crlfDelay: Infinity })) {
      const request = toRequest(parseLine(raw));
      if (request) requests.push(request);
    }
  }
  return requests;
}

async function main(argv) {
  const files = [];
  let minCount = 1;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--help' || argv[i] === '-h') {
      console.log(HELP);
      return;
    }
    if (argv[i] === '--min-count') {
      minCount = Number(argv[(i += 1)]);
      if (!Number.isInteger(minCount) || minCount < 1) {
        console.error(`--min-count needs a whole number of at least 1\n\n${HELP}`);
        process.exitCode = 2;
        return;
      }
    } else files.push(argv[i]);
  }
  console.log(formatReport(buildReport(await readRequests(files)), { minCount }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
