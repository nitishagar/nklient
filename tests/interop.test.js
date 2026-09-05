/* eslint-disable no-unused-expressions */
const { expect } = require('chai');
const http = require('http');
const nklient = require('../index');

// R10 interop hardening — gaps found benchmarking against axios/got:
// credential stripping on cross-host redirects, 303/301 method rewriting,
// opt-in validateStatus + ok flag, baseURL slash joining. Live servers;
// method/header assertions need wire truth nock cannot observe.
describe('Interop hardening (R10)', () => {
  let a;
  let b;
  let urlA;
  let urlB;

  before(done => {
    b = http.createServer((req, res) => {
      let body = '';
      req.on('data', c => {
        body += c;
      });
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          method: req.method,
          auth: req.headers.authorization || null,
          cookie: req.headers.cookie || null,
          body
        }));
      });
    });
    b.listen(0, () => {
      urlB = `http://localhost:${b.address().port}`;
      a = http.createServer((req, res) => {
        let body = '';
        req.on('data', c => {
          body += c;
        });
        req.on('end', () => {
          const respond = (code, location) => {
            res.writeHead(code, { Location: location });
            res.end();
          };
          if (req.url === '/p303') {
            respond(303, `${urlB}/land`);
          } else if (req.url === '/p301') {
            respond(301, `${urlB}/land`);
          } else if (req.url === '/p307') {
            respond(307, `${urlB}/land`);
          } else if (req.url === '/same') {
            respond(302, '/echo');
          } else if (req.url === '/echo') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              method: req.method,
              auth: req.headers.authorization || null,
              body
            }));
          } else if (req.url === '/missing') {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'nope' }));
          } else {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
          }
        });
      });
      a.listen(0, () => {
        urlA = `http://localhost:${a.address().port}`;
        done();
      });
    });
  });

  after(done => {
    a.close(() => b.close(done));
  });

  it('strips authorization and cookies on cross-host redirects', async () => {
    const response = await nklient.post(`${urlA}/p307`)
      .headers({ Authorization: 'Bearer SECRET', Cookie: 's=1' })
      .json({ a: 1 })
      .blockPrivateNetworks(false)
      .exec();
    expect(response.statusCode).to.equal(200);
    expect(response.body.auth).to.equal(null);
    expect(response.body.cookie).to.equal(null);
  });

  it('keeps authorization on same-host redirects', async () => {
    const response = await nklient.get(`${urlA}/same`)
      .headers('Authorization', 'Bearer KEEP')
      .exec();
    expect(response.body.auth).to.equal('Bearer KEEP');
  });

  it('rewrites POST to GET on 303 and drops the body', async () => {
    const response = await nklient.post(`${urlA}/p303`)
      .json({ a: 1 })
      .blockPrivateNetworks(false)
      .exec();
    expect(response.body.method).to.equal('GET');
    expect(response.body.body).to.equal('');
  });

  it('rewrites POST to GET on 301, preserves it on 307', async () => {
    const r301 = await nklient.post(`${urlA}/p301`)
      .json({ a: 1 })
      .blockPrivateNetworks(false)
      .exec();
    expect(r301.body.method).to.equal('GET');
    const r307 = await nklient.post(`${urlA}/p307`)
      .json({ a: 1 })
      .blockPrivateNetworks(false)
      .exec();
    expect(r307.body.method).to.equal('POST');
    expect(JSON.parse(r307.body.body)).to.deep.equal({ a: 1 });
  });

  it('resolves every status by default but exposes ok', async () => {
    const okRes = await nklient.get(`${urlA}/`).exec();
    expect(okRes.ok).to.be.true;
    const missRes = await nklient.get(`${urlA}/missing`).exec();
    expect(missRes.statusCode).to.equal(404);
    expect(missRes.ok).to.be.false;
  });

  it('validateStatus rejects HttpStatusError without retry or wrap', async () => {
    let hits = 0;
    const c = http.createServer((req, res) => {
      hits++;
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({}));
    });
    await new Promise(resolve => c.listen(0, resolve));
    try {
      await nklient.get(`http://localhost:${c.address().port}/x`)
        .retry({ attempts: 3, delay: 5, backoffMultiplier: 1, retryOnStatusCodes: [503] })
        .validateStatus(status => status < 400)
        .exec();
      expect.fail('should have thrown');
    } catch (err) {
      expect(err.name).to.equal('HttpStatusError');
      expect(err.code).to.equal('ERR_HTTP_STATUS');
      expect(err.statusCode).to.equal(404);
      expect(err.response.body).to.deep.equal({});
      expect(hits).to.equal(1);
    } finally {
      c.close();
    }
  });

  it('validateStatus requires a function', () => {
    expect(() => nklient.get('http://example.com/').validateStatus('yes')).to.throw(TypeError);
  });

  it('joins baseUrl and path with exactly one slash', async () => {
    const sub = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ path: new URL(req.url, 'http://x').pathname }));
    });
    await new Promise(resolve => sub.listen(0, resolve));
    const port = sub.address().port;
    try {
      const cases = [
        [`http://localhost:${port}/api`, '/users', '/api/users'],
        [`http://localhost:${port}/api/`, '/users', '/api/users'],
        [`http://localhost:${port}/api`, 'users', '/api/users'],
        [`http://localhost:${port}`, '/users', '/users']
      ];
      for (const [base, uri, want] of cases) {
        const client = nklient.createClient({ baseUrl: base });
        const response = await client.get(uri).exec();
        expect(response.body.path).to.equal(want);
      }
    } finally {
      sub.close();
    }
  });
});
