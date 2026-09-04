// guards-and-boundaries.js — redirect-security guards and boundary inputs.
// Runs fully offline against a local http server:
//   node examples/guards-and-boundaries.js
const http = require('http');
const nklient = require('../index');

async function main() {
  const server = http.createServer((req, res) => {
    if (req.url === '/go-private') {
      res.writeHead(302, { Location: 'http://127.0.0.1:9/admin' });
      res.end();
    } else if (req.url === '/go-evil') {
      res.writeHead(302, { Location: 'http://malicious.test/' });
      res.end();
    } else if (req.url === '/big') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('x'.repeat(100 * 1024));
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    }
  });
  await new Promise(resolve => server.listen(0, resolve));
  const base = `http://localhost:${server.address().port}`;

  // 1. Private-network pivots are blocked by default (PRIVATE_NETWORK).
  try {
    await nklient.get(`${base}/go-private`).exec();
  } catch (err) {
    console.log('private pivot ->', err.code);
  }

  // 2. Domain blocklist wins (BLOCKED_DOMAIN, no network hit).
  try {
    await nklient.get(`${base}/go-evil`).blockedDomains(['malicious.test']).exec();
  } catch (err) {
    console.log('blocklist ->', err.code);
  }

  // 3. Oversize bodies are destroyed mid-stream (ERR_RESPONSE_TOO_LARGE).
  try {
    await nklient.get(`${base}/big`).maxResponseSize(1024).exec();
  } catch (err) {
    console.log('oversize ->', err.code);
  }

  // 4. Negative numerics throw RangeError at the setter seam (sync).
  try {
    nklient.get(`${base}/`).timeout(-1);
  } catch (err) {
    console.log('negative timeout ->', err.name);
  }

  // 5. Same API, allowed: plain JSON GET with a response.data alias.
  const ok = await nklient.get(`${base}/`).exec();
  console.log('plain GET ->', ok.statusCode, JSON.stringify(ok.data));

  server.close();
}

main().catch(err => {
  console.error('example failed:', err);
  process.exitCode = 1;
});
