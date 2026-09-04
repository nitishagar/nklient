/* eslint-disable no-unused-expressions */
const { expect } = require('chai');
const nock = require('nock');
const nklient = require('../index');

// S2 pinned boundary semantics (PLAN S2; aligned with ConfigLoader minima
// timeout/maxRedirects minimum 0, retry.attempts/delay minimum 0):
// negative -> throw RangeError at the setter seam (sync);
// zero -> per-field: timeout 0 = no timeout, maxRedirects 0 = no follows,
// maxResponseSize 0 = no limit, attempts 0/1 = single attempt, delay 0 = no delay.
describe('Boundary Inputs (S2)', () => {
  afterEach(() => {
    nock.cleanAll();
  });

  it('timeout 0 disables timeout (slow response succeeds)', async () => {
    nock('http://example.com')
      .get('/slow-ok')
      .delayConnection(100)
      .reply(200, { data: 'ok' });

    const response = await nklient.get('http://example.com/slow-ok')
      .timeout(0)
      .exec();

    expect(response.statusCode).to.equal(200);
  });

  it('negative timeout (scalar and object) throws RangeError', () => {
    expect(() => nklient.get('http://example.com/x').timeout(-1)).to.throw(RangeError);
    expect(() => nklient.get('http://example.com/x').timeout(0 - 5)).to.throw(RangeError);
    expect(() => nklient.get('http://example.com/x').timeout({ overall: -1 })).to.throw(RangeError);
    expect(() => nklient.get('http://example.com/x').timeout({ connect: -5 })).to.throw(RangeError);
    expect(() => nklient.get('http://example.com/x').timeout({ response: -5 })).to.throw(RangeError);
  });

  it('maxRedirects 0 follows nothing (first redirect rejects)', async () => {
    nock('http://example.com')
      .get('/redir')
      .reply(302, undefined, { Location: 'http://example.com/final' });

    try {
      await nklient.get('http://example.com/redir')
        .maxRedirects(0)
        .exec();
      expect.fail('Should have rejected');
    } catch (error) {
      expect(error.name).to.equal('MaxRedirectsError');
      expect(error.code).to.equal('ERR_MAX_REDIRECTS');
    }
  });

  it('negative maxRedirects throws RangeError', () => {
    expect(() => nklient.get('http://example.com/x').maxRedirects(-1)).to.throw(RangeError);
  });

  it('maxResponseSize negative throws; zero means no limit', async () => {
    expect(() => nklient.get('http://example.com/x').maxResponseSize(-1)).to.throw(RangeError);

    nock('http://example.com')
      .get('/small')
      .reply(200, { data: 'ok' });

    const response = await nklient.get('http://example.com/small')
      .maxResponseSize(0)
      .exec();

    expect(response.statusCode).to.equal(200);
  });

  it('retry attempts 0 yields single attempt (no retry, no exhaustion)', async () => {
    let attempts = 0;
    nock('http://example.com')
      .get('/once')
      .times(3)
      .reply(() => {
        attempts++;
        return [503, { error: 'fail' }];
      });

    const response = await nklient.get('http://example.com/once')
      .retry({ attempts: 0, delay: 10, backoffMultiplier: 1, retryOnStatusCodes: [503] })
      .exec();

    expect(response.statusCode).to.equal(503);
    expect(attempts).to.equal(1);
  });

  it('negative retry attempts throws RangeError', () => {
    expect(() => nklient.get('http://example.com/x').retry({ attempts: -1 })).to.throw(RangeError);
  });

  it('retry delay negative throws; zero retries immediately', async () => {
    expect(() => nklient.get('http://example.com/x').retry({ attempts: 2, delay: -5 })).to.throw(RangeError);

    let attempts = 0;
    nock('http://example.com')
      .get('/fast-retry')
      .times(2)
      .reply(() => {
        attempts++;
        if (attempts === 1) {
          return [503, { error: 'fail' }];
        }
        return [200, { success: true }];
      });

    const start = Date.now();
    const response = await nklient.get('http://example.com/fast-retry')
      .retry({ attempts: 2, delay: 0, backoffMultiplier: 1, retryOnStatusCodes: [503] })
      .exec();
    const elapsed = Date.now() - start;

    expect(response.statusCode).to.equal(200);
    expect(attempts).to.equal(2);
    expect(elapsed).to.be.below(1000);
  });

  it('non-finite timeout (NaN/Infinity, scalar and object) throws RangeError', () => {
    expect(() => nklient.get('http://example.com/x').timeout(NaN)).to.throw(RangeError);
    expect(() => nklient.get('http://example.com/x').timeout(Infinity)).to.throw(RangeError);
    expect(() => nklient.get('http://example.com/x').timeout({ overall: NaN })).to.throw(RangeError);
    expect(() => nklient.get('http://example.com/x').timeout({ connect: Infinity })).to.throw(RangeError);
    expect(() => nklient.get('http://example.com/x').timeout({ response: -Infinity })).to.throw(RangeError);
  });

  it('non-finite maxRedirects/maxResponseSize throws RangeError', () => {
    expect(() => nklient.get('http://example.com/x').maxRedirects(NaN)).to.throw(RangeError);
    expect(() => nklient.get('http://example.com/x').maxRedirects(Infinity)).to.throw(RangeError);
    expect(() => nklient.get('http://example.com/x').maxResponseSize(NaN)).to.throw(RangeError);
    expect(() => nklient.get('http://example.com/x').maxResponseSize(Infinity)).to.throw(RangeError);
  });

  it('non-finite retry attempts/delay throws RangeError', () => {
    expect(() => nklient.get('http://example.com/x').retry({ attempts: NaN })).to.throw(RangeError);
    expect(() => nklient.get('http://example.com/x').retry({ attempts: Infinity })).to.throw(RangeError);
    expect(() => nklient.get('http://example.com/x').retry({ attempts: 2, delay: NaN })).to.throw(RangeError);
    expect(() => nklient.get('http://example.com/x').retry({ attempts: 2, delay: Infinity })).to.throw(RangeError);
  });

  it('non-finite createClient config is rejected by schema validation', () => {
    expect(() => nklient.createClient({ timeout: NaN })).to.throw('Invalid configuration');
    expect(() => nklient.createClient({ maxRedirects: Infinity })).to.throw('Invalid configuration');
    expect(() => nklient.createClient({ retry: { attempts: NaN } })).to.throw('Invalid configuration');
    expect(() => nklient.createClient({ retry: { delay: Infinity } })).to.throw('Invalid configuration');
  });
});
