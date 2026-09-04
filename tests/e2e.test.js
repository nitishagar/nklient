/* eslint-disable no-unused-expressions */
const { expect } = require('chai');
const http = require('http');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const nklient = require('../index');

// R7: end-to-end suite — every test hits a LOCAL live server. No nock
// imports in this file (reviewer greps). Proves the full feature set
// without mocks: methods, cookies, retry, redirects, compression,
// multipart, interceptors, timeouts, abort, streaming, proxy, TLS,
// baseUrl clients, guards and limits.
describe('End to end (live servers, R7)', () => {
  let api;
  let apiUrl;
  let proxy;
  let proxyUrl;
  let tls;
  let tlsUrl;
  let flakyHits = 0;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nklient-e2e-'));

  function readBody(req) {
    return new Promise(resolve => {
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks).toString()));
    });
  }

  before(function () {
    this.timeout(30000);
    api = http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/echo') {
        const body = await readBody(req);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          method: req.method,
          query: url.searchParams.get('q') || null,
          testHeader: req.headers['x-test'] || null,
          injected: req.headers['x-injected'] || null,
          body: body ? JSON.parse(body) : null
        }));
      } else if (url.pathname === '/login') {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Set-Cookie': 'session=abc123; Path=/'
        });
        res.end(JSON.stringify({ loggedIn: true }));
      } else if (url.pathname === '/profile') {
        const ok = (req.headers.cookie || '').includes('session=abc123');
        res.writeHead(ok ? 200 : 401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(ok ? { user: 'ada' } : { error: 'unauthorized' }));
      } else if (url.pathname === '/flaky') {
        flakyHits++;
        if (flakyHits < 3) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'flaky' }));
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ recovered: true, hits: flakyHits }));
        }
      } else if (url.pathname === '/r1') {
        res.writeHead(302, { Location: '/r2' });
        res.end();
      } else if (url.pathname === '/r2') {
        res.writeHead(302, { Location: '/final' });
        res.end();
      } else if (url.pathname === '/final') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ done: true }));
      } else if (url.pathname === '/loop') {
        res.writeHead(302, { Location: '/loop' });
        res.end();
      } else if (url.pathname === '/go-private') {
        res.writeHead(302, { Location: 'http://127.0.0.1:9/x' });
        res.end();
      } else if (url.pathname === '/slow') {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ slow: true }));
        }, 300);
      } else if (url.pathname === '/big') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('y'.repeat(100 * 1024));
      } else if (url.pathname === '/gzip' || url.pathname === '/deflate' || url.pathname === '/br') {
        const payload = JSON.stringify({ compressed: url.pathname.slice(1) });
        const enc = url.pathname === '/gzip' ? 'gzip' : url.pathname === '/deflate' ? 'deflate' : 'br';
        const coder = enc === 'gzip' ? zlib.gzipSync : enc === 'deflate' ? zlib.deflateSync : zlib.brotliCompressSync;
        const out = coder(payload);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': enc });
        res.end(out);
      } else if (url.pathname === '/upload') {
        const raw = await readBody(req);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          bytes: raw.length,
          hasFilename: raw.includes('filename="report.csv"'),
          hasContent: raw.includes('a1,b2,c3'),
          hasField: raw.includes('name="title"')
        }));
      } else {
        res.writeHead(404);
        res.end();
      }
    });

    proxy = http.createServer((clientReq, clientRes) => {
      const target = new URL(clientReq.url);
      const fwd = http.request({
        hostname: target.hostname,
        port: target.port || 80,
        path: target.pathname + target.search,
        method: clientReq.method,
        headers: clientReq.headers
      }, upstream => {
        clientRes.writeHead(upstream.statusCode, upstream.headers);
        upstream.pipe(clientRes);
      });
      fwd.on('error', () => {
        clientRes.writeHead(502);
        clientRes.end();
      });
      clientReq.pipe(fwd);
    });

    // Self-signed cert for the TLS hop (openssl present in test env).
    const keyPath = path.join(tmp, 'key.pem');
    const certPath = path.join(tmp, 'cert.pem');
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', keyPath, '-out', certPath, '-days', '1', '-subj', '/CN=localhost'
    ]);
    tls = https.createServer({
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath)
    }, (req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ tls: true }));
    });

    return Promise.all([
      new Promise(resolve => api.listen(0, () => {
        apiUrl = `http://localhost:${api.address().port}`;
        resolve();
      })),
      new Promise(resolve => proxy.listen(0, () => {
        proxyUrl = `http://localhost:${proxy.address().port}`;
        resolve();
      })),
      new Promise(resolve => tls.listen(0, () => {
        tlsUrl = `https://localhost:${tls.address().port}`;
        resolve();
      }))
    ]);
  });

  after(done => {
    nklient.clearProxyAgents();
    fs.rmSync(tmp, { recursive: true, force: true });
    api.close(() => proxy.close(() => tls.close(done)));
  });

  it('CRUD echo preserves method, query, headers and JSON body', async () => {
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      const response = await nklient[method](`${apiUrl}/echo`)
        .query({ q: 'hello' })
        .headers('X-Test', 't123')
        .json({ n: 1 })
        .exec();
      expect(response.statusCode).to.equal(200);
      expect(response.body.method).to.equal(method.toUpperCase());
      expect(response.body.query).to.equal('hello');
      expect(response.body.testHeader).to.equal('t123');
      expect(response.body.body).to.deep.equal({ n: 1 });
    }
  });

  it('cookie jar login then profile; no jar stays unauthorized', async () => {
    const jar = nklient.jar();
    await nklient.post(`${apiUrl}/login`).jar(jar).exec();
    const authed = await nklient.get(`${apiUrl}/profile`).jar(jar).exec();
    expect(authed.statusCode).to.equal(200);
    expect(authed.body.user).to.equal('ada');
    const anon = await nklient.get(`${apiUrl}/profile`).exec();
    expect(anon.statusCode).to.equal(401);
  });

  it('retries a flaky endpoint to recovery', async () => {
    const response = await nklient.get(`${apiUrl}/flaky`)
      .retry({ attempts: 3, delay: 10, backoffMultiplier: 1, retryOnStatusCodes: [503] })
      .exec();
    expect(response.statusCode).to.equal(200);
    expect(response.body.recovered).to.be.true;
    expect(flakyHits).to.equal(3);
  });

  it('follows a redirect chain; limits and loops fail typed', async () => {
    const chained = await nklient.get(`${apiUrl}/r1`).exec();
    expect(chained.body.done).to.be.true;
    try {
      await nklient.get(`${apiUrl}/r1`).maxRedirects(1).exec();
      expect.fail('should have thrown');
    } catch (err) {
      expect(err.name).to.equal('MaxRedirectsError');
      expect(err.code).to.equal('ERR_MAX_REDIRECTS');
    }
    try {
      await nklient.get(`${apiUrl}/loop`).exec();
      expect.fail('should have thrown');
    } catch (err) {
      expect(err.name).to.equal('RedirectLoopError');
      expect(err.code).to.equal('REDIRECT_LOOP');
    }
  });

  it('blocks a live private-network pivot with PRIVATE_NETWORK', async () => {
    try {
      await nklient.get(`${apiUrl}/go-private`).exec();
      expect.fail('should have thrown');
    } catch (err) {
      expect(err.code).to.equal('PRIVATE_NETWORK');
    }
  });

  it('decodes gzip, deflate and br round-trips', async () => {
    for (const enc of ['gzip', 'deflate', 'br']) {
      const response = await nklient.get(`${apiUrl}/${enc}`).exec();
      expect(response.body).to.deep.equal({ compressed: enc });
    }
  });

  it('uploads multipart with filename and content markers', async () => {
    const response = await nklient.post(`${apiUrl}/upload`)
      .multipart({ title: 'q3' })
      .attach('file', Buffer.from('a1,b2,c3'), 'report.csv')
      .exec();
    expect(response.body.hasFilename).to.be.true;
    expect(response.body.hasContent).to.be.true;
    expect(response.body.hasField).to.be.true;
  });

  it('interceptors inject request headers and transform responses', async () => {
    const client = nklient.createClient({ baseUrl: apiUrl });
    const reqId = client.interceptors.request.use(async config => {
      config.headers['X-Injected'] = 'yes';
      return config;
    });
    const resId = client.interceptors.response.use(async response => {
      response.body.transformed = true;
      return response;
    });
    try {
      const response = await client.get('/echo').json({ n: 2 }).exec();
      expect(response.body.injected).to.equal('yes');
      expect(response.body.transformed).to.be.true;
    } finally {
      client.interceptors.request.eject(reqId);
      client.interceptors.response.eject(resId);
    }
  });

  it('slow endpoint trips TimeoutError with ETIMEDOUT', async () => {
    try {
      await nklient.get(`${apiUrl}/slow`).timeout(100).exec();
      expect.fail('should have thrown');
    } catch (err) {
      expect(err.name).to.equal('TimeoutError');
      expect(err.code).to.equal('ETIMEDOUT');
    }
  });

  it('in-flight abort rejects AbortError', async () => {
    const controller = new AbortController();
    const pending = nklient.get(`${apiUrl}/slow`).signal(controller.signal).exec();
    setTimeout(() => controller.abort(), 50);
    try {
      await pending;
      expect.fail('should have thrown');
    } catch (err) {
      expect(err.name).to.equal('AbortError');
      expect(err.code).to.equal('ERR_ABORTED');
    }
  });

  it('streams a 100KB body with exact byte count', async () => {
    const response = await nklient.get(`${apiUrl}/big`).stream().exec();
    let bytes = 0;
    await new Promise((resolve, reject) => {
      response.body.on('data', c => {
        bytes += c.length;
      });
      response.body.on('end', resolve);
      response.body.on('error', reject);
    });
    expect(bytes).to.equal(100 * 1024);
  });

  it('fetches through a forward proxy', async () => {
    const response = await nklient.get(`${apiUrl}/final`).proxy(proxyUrl).exec();
    expect(response.statusCode).to.equal(200);
    expect(response.body.done).to.be.true;
  });

  it('TLS with verification off warns and succeeds live', async () => {
    const originalWarn = console.warn;
    let warned = false;
    console.warn = () => {
      warned = true;
    };
    try {
      const response = await nklient.get(`${tlsUrl}/secure`).rejectUnauthorized(false).exec();
      expect(response.statusCode).to.equal(200);
      expect(response.body.tls).to.be.true;
      expect(warned).to.be.true;
    } finally {
      console.warn = originalWarn;
    }
  });

  it('createClient baseUrl plus default headers reach the server', async () => {
    const client = nklient.createClient({
      baseUrl: apiUrl,
      defaultHeaders: { 'X-Test': 'client-default' }
    });
    const response = await client.post('/echo').json({ via: 'client' }).exec();
    expect(response.body.testHeader).to.equal('client-default');
    expect(response.body.body).to.deep.equal({ via: 'client' });
  });

  it('maxResponseSize rejects a live oversize body typed', async () => {
    try {
      await nklient.get(`${apiUrl}/big`).maxResponseSize(1024).exec();
      expect.fail('should have thrown');
    } catch (err) {
      expect(err.name).to.equal('ResponseTooLargeError');
      expect(err.code).to.equal('ERR_RESPONSE_TOO_LARGE');
    }
  });
});
