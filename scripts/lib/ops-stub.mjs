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
import { appendFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';

const [logFile, portFile, bind = '127.0.0.1'] = process.argv.slice(2);
if (!logFile || !portFile) {
  console.error('usage: node scripts/lib/ops-stub.mjs <request-log> <port-file> [bind-address]');
  process.exit(2);
}
const { STUB_TOKEN, STUB_IDENTIFIER, STUB_PASSWORD } = process.env;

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
