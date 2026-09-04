/* eslint-disable no-unused-expressions */
const { expect } = require('chai');
const http = require('http');
const nklient = require('../index');

// S4: aborting a `.stream()` response mid-body must tear the stream down
// promptly (no hang). Live http server with a never-ending slow body — nock
// cannot model mid-body aborts.
describe('Stream mid-body abort (S4)', () => {
  let server;
  let serverUrl;

  before(done => {
    server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.write('chunk-1');
      const timer = setInterval(() => {
        try {
          res.write('more-data');
        } catch (err) {
          clearInterval(timer);
        }
      }, 25);
      req.on('close', () => clearInterval(timer));
    });
    server.listen(0, () => {
      serverUrl = `http://localhost:${server.address().port}`;
      done();
    });
  });

  after(done => {
    server.close(done);
  });

  it('aborting a .stream() response mid-body destroys the stream promptly (no hang)', async () => {
    const controller = new AbortController();
    const response = await nklient.get(`${serverUrl}/slow-body`)
      .stream()
      .signal(controller.signal)
      .exec();

    const outcome = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for stream teardown after abort (hang)')), 5000);
      let aborted = false;
      response.body.on('data', () => {
        if (!aborted) {
          aborted = true;
          controller.abort();
        }
      });
      response.body.on('error', err => {
        clearTimeout(timer);
        resolve(err);
      });
      response.body.on('end', () => {
        clearTimeout(timer);
        resolve(null);
      });
    });

    // The PassThrough must be torn down, and the stream must surface a
    // failure (AbortError preferred; the ECONNRESET raised by socket
    // teardown is the accepted stream-error equivalent) — never hang.
    expect(response.body.destroyed).to.equal(true);
    expect(outcome).to.be.instanceOf(Error);
    expect(['AbortError', 'Error']).to.include(outcome.name);
  });
});
