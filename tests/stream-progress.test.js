/* eslint-disable no-unused-expressions */
const { expect } = require('chai');
const http = require('http');
const nklient = require('../index');

// R4 probe: onDownloadProgress determinism in buffered mode — `loaded` must
// be monotonically non-decreasing and the terminal emission must equal the
// total bytes received. Live http server; nock cannot model chunk timing.
describe('Download progress determinism (R4)', () => {
  let server;
  let serverUrl;

  before(done => {
    server = http.createServer((req, res) => {
      if (req.url === '/sized') {
        const body = 'x'.repeat(4096);
        res.writeHead(200, {
          'Content-Type': 'text/plain',
          'Content-Length': Buffer.byteLength(body)
        });
        // Emit in 8 uneven writes to exercise per-chunk emission.
        for (let i = 0; i < 8; i++) {
          res.write(body.slice(i * 512, (i + 1) * 512));
        }
        res.end();
      } else {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.write('chunk-a-');
        setTimeout(() => {
          res.write('chunk-b-');
          setTimeout(() => {
            res.end('chunk-c');
          }, 20);
        }, 20);
      }
    });
    server.listen(0, () => {
      serverUrl = `http://localhost:${server.address().port}`;
      done();
    });
  });

  after(done => {
    server.close(done);
  });

  it('emits monotonic loaded with content-length total and exact terminal', async () => {
    const calls = [];
    const response = await nklient.get(`${serverUrl}/sized`)
      .onDownloadProgress(progress => {
        calls.push({ ...progress });
      })
      .exec();

    expect(response.statusCode).to.equal(200);
    expect(calls.length).to.be.above(0);
    for (let i = 1; i < calls.length; i++) {
      expect(calls[i].loaded).to.be.at.least(calls[i - 1].loaded);
    }
    for (const call of calls) {
      expect(call.total).to.equal(4096);
    }
    expect(calls[calls.length - 1].loaded).to.equal(4096);
  });

  it('emits monotonic loaded with undefined total on chunked bodies', async () => {
    const calls = [];
    const response = await nklient.get(`${serverUrl}/chunked`)
      .onDownloadProgress(progress => {
        calls.push({ ...progress });
      })
      .exec();

    expect(response.statusCode).to.equal(200);
    expect(response.body).to.equal('chunk-a-chunk-b-chunk-c');
    expect(calls.length).to.be.above(0);
    for (let i = 1; i < calls.length; i++) {
      expect(calls[i].loaded).to.be.at.least(calls[i - 1].loaded);
    }
    for (const call of calls) {
      expect(call.total).to.equal(undefined);
    }
    expect(calls[calls.length - 1].loaded).to.equal(Buffer.byteLength('chunk-a-chunk-b-chunk-c'));
  });
});
