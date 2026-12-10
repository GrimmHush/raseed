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
//   /ok/api/auth/login          200 {"accessToken": STUB_TOKEN} when the JSON body carries the
//                               expected identifier and password, else 401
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
