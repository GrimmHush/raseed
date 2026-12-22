// A stand-in for Better Stack's heartbeat endpoint and for the Raseed API, used only by
// scripts/ops-job-test.sh. Node is the one runtime the test can count on (Git Bash has no nc or python).
//
//   node scripts/lib/ops-stub.mjs <request-log> <port-file> [bind-address]
//
// Every request is appended to <request-log> as "METHOD /path" (the path only: never a header or a body).
// The listening port is written to <port-file> once the server is up.
//
//   /hb/...                     200, a heartbeat ping
//   /ok/api/health/ready        200 {"status":"ok","db":"up"}
//   /ok/api/auth/login          422 unless the JSON body has the shape of the API's loginSchema
//                               (packages/shared/src/schemas/auth.ts: identifier, password AND a
//                               non-empty deviceId, nothing else required); then 200
//                               {"accessToken": STUB_TOKEN} for the expected identifier and password,
//                               else 401
//   /ok/api/dashboard           200 {} when "Authorization: Bearer STUB_TOKEN" is sent, else 401
//   /dashfail/api/...           as /ok, except the dashboard answers 500
//   /down/api/...               500 on everything
//   /jobs-<mode>/jobs/<job>     the API's POST /jobs/:job (M15 Task 6, D-122), as backup.sh's run_jobs calls it:
//                               401 unless "Authorization: Bearer STUB_JOBS_TOKEN"; 422 unless the body is the
//                               shape of jobRunBodySchema (an object with at most an optional string `cursor`);
//                               404 for a job not in JOB_NAMES. ledger-reconcile answers two pages (nextCursor
//                               "page-2", then null), the others one. <mode>: ok (no findings), findings (2 on
//                               ledger-reconcile's second page), down (500), notjson (200 with a text body),
//                               stuck (ledger-reconcile answers nextCursor "page-2" forever), paystackdown (as ok,
//                               but paystack-reconcile answers 503 PAYMENT_PROVIDER_UNAVAILABLE, as the API does when
//                               Paystack cannot be read: M15 Task 8, D-124), sweepfail / termsfail / metricsfail (as ok,
//                               but billing-sweep / terms-notice / metrics-rollup answers findings 1: the count the API
//                               gives a company that threw in JobsController; M19 T5, D-181).
//                               Each job call also logs "JOB <mode> <job> <cursor or ->" (the cursor is no secret).
import { appendFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';

const [logFile, portFile, bind = '127.0.0.1'] = process.argv.slice(2);
if (!logFile || !portFile) {
  console.error('usage: node scripts/lib/ops-stub.mjs <request-log> <port-file> [bind-address]');
  process.exit(2);
}
const { STUB_TOKEN, STUB_IDENTIFIER, STUB_PASSWORD, STUB_JOBS_TOKEN } = process.env;
const JOB_NAMES = ['ledger-reconcile', 'paystack-reconcile', 'paddle-reconcile', 'billing-sweep', 'terms-notice', 'metrics-rollup'];

/** POST /jobs/:job as the API answers it (src/jobs/jobs.controller.ts), restated for the stub. */
function job(res, mode, name, req, raw) {
  if (!STUB_JOBS_TOKEN || req.headers.authorization !== `Bearer ${STUB_JOBS_TOKEN}`) return send(res, 401, { code: 'UNAUTHENTICATED' });
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return send(res, 422, { code: 'VALIDATION_FAILED' });
  }
  const shapeOk =
    typeof body === 'object' && body !== null && !Array.isArray(body) && Object.keys(body).every((k) => k === 'cursor') &&
    (body.cursor === undefined || (typeof body.cursor === 'string' && body.cursor.length <= 200));
  if (!shapeOk) return send(res, 422, { code: 'VALIDATION_FAILED' });
  if (!JOB_NAMES.includes(name)) return send(res, 404, { code: 'NOT_FOUND' });
  appendFileSync(logFile, `JOB ${mode} ${name} ${body.cursor ?? '-'}\n`);
  if (mode === 'down') return send(res, 500, { code: 'INTERNAL' });
  if (mode === 'paystackdown' && name === 'paystack-reconcile') return send(res, 503, { code: 'PAYMENT_PROVIDER_UNAVAILABLE' });
  if (mode === 'notjson') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    return res.end('ok');
  }
  const first = body.cursor === undefined;
  if (name === 'ledger-reconcile' && (first || mode === 'stuck')) return send(res, 200, { job: name, processed: 25, findings: 0, nextCursor: 'page-2' });
  const failedCompany = { sweepfail: 'billing-sweep', termsfail: 'terms-notice', metricsfail: 'metrics-rollup' }[mode] === name;
  const findings = mode === 'findings' && name === 'ledger-reconcile' ? 2 : failedCompany ? 1 : 0;
  return send(res, 200, { job: name, processed: first ? 4 : 3, findings, nextCursor: null });
}

// The shape of loginSchema (packages/shared/src/schemas/auth.ts), restated here because this stub runs
// without a build of the shared package. Keep the two in step: a field the API requires and the
// synthetic check omits must fail here, as it would in production (422 VALIDATION_FAILED).
const str = (v, min, max) => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;
function loginShapeProblems(body) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return ['body'];
  const problems = [];
  if (!str(body.identifier, 3, 254)) problems.push('identifier');
  if (typeof body.password !== 'string' || body.password.length < 12 || body.password.length > 128) problems.push('password');
  if (!str(body.deviceId, 1, 200)) problems.push('deviceId');
  return problems;
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

const server = createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  appendFileSync(logFile, `${req.method} ${path}\n`);
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    if (path.startsWith('/hb/')) return send(res, 200, { ok: true });
    const j = /^\/jobs-(ok|findings|down|notjson|stuck|paystackdown|sweepfail|termsfail|metricsfail)\/jobs\/([^/]+)$/.exec(path);
    if (j && req.method === 'POST') return job(res, j[1], j[2], req, raw);
    const m = /^\/(ok|dashfail|down)(\/api\/.*)$/.exec(path);
    if (!m) return send(res, 404, { error: 'not found' });
    const [, mode, route] = m;
    if (mode === 'down') return send(res, 500, { error: 'down' });
    if (route === '/api/health/ready' && req.method === 'GET') return send(res, 200, { status: 'ok', db: 'up' });
    if (route === '/api/auth/login' && req.method === 'POST') {
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        return send(res, 400, { error: 'bad json' });
      }
      const problems = loginShapeProblems(body);
      if (problems.length) return send(res, 422, { code: 'VALIDATION_FAILED', fields: problems });
      const good = body.identifier === STUB_IDENTIFIER && body.password === STUB_PASSWORD;
      return good ? send(res, 200, { accessToken: STUB_TOKEN, user: {} }) : send(res, 401, { error: 'bad credentials' });
    }
    if (route === '/api/dashboard' && req.method === 'GET') {
      if (req.headers.authorization !== `Bearer ${STUB_TOKEN}`) return send(res, 401, { error: 'no token' });
      return mode === 'dashfail' ? send(res, 500, { error: 'boom' }) : send(res, 200, {});
    }
    return send(res, 404, { error: 'not found' });
  });
});

server.listen(0, bind, () => {
  writeFileSync(portFile, String(server.address().port));
});
