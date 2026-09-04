/* eslint-disable no-unused-expressions */
const { expect } = require('chai');
const nklient = require('../index');

// R5a: zero-dependency transcription proofs — hand validator enforces the
// formerly-Ajv contract, and the hand LRU evicts/expires/disposes.
describe('Zero-dependency core (R5a)', () => {
  describe('validator enforcement (previously untested Ajv surface)', () => {
    it('rejects unknown top-level and retry keys', () => {
      expect(() => nklient.createClient({ bogus: 1 })).to.throw('Invalid configuration');
      expect(() => nklient.createClient({ retry: { bogus: 1 } })).to.throw('Invalid configuration');
    });

    it('rejects non-uri baseUrl values', () => {
      expect(() => nklient.createClient({ baseUrl: 'not a uri' })).to.throw('Invalid configuration');
      expect(() => nklient.createClient({ baseUrl: '' })).to.throw('Invalid configuration');
    });

    it('rejects out-of-range status codes and backoff minima', () => {
      expect(() => nklient.createClient({ retry: { retryOnStatusCodes: [99] } })).to.throw('Invalid configuration');
      expect(() => nklient.createClient({ retry: { retryOnStatusCodes: [600] } })).to.throw('Invalid configuration');
      expect(() => nklient.createClient({ retry: { backoffMultiplier: 0.5 } })).to.throw('Invalid configuration');
      expect(() => nklient.createClient({ retry: { retryOnStatusCodes: '500' } })).to.throw('Invalid configuration');
    });

    it('accepts digit-string coercion like the former schema did', () => {
      const client = nklient.createClient({ timeout: '5000', retry: { backoffMultiplier: '2' } });
      expect(client.config.timeout).to.equal(5000);
      expect(client.config.retry.backoffMultiplier).to.equal(2);
    });

    it('rejects non-object retry and non-array domain lists', () => {
      expect(() => nklient.createClient({ retry: null })).to.throw('Invalid configuration');
      expect(() => nklient.createClient({ allowedDomains: 'example.com' })).to.throw('Invalid configuration');
      expect(() => nklient.createClient({ defaultHeaders: 'x' })).to.throw('Invalid configuration');
    });
  });

  describe('hand LRU behavior', () => {
    const { LruCache } = require('../dist/util/lru-cache');

    it('evicts least-recently-used beyond max', () => {
      const cache = new LruCache({ max: 2 });
      cache.set('a', 1);
      cache.set('b', 2);
      expect(cache.get('a')).to.equal(1);
      cache.set('c', 3);
      expect(cache.has('b')).to.be.false;
      expect(cache.get('a')).to.equal(1);
      expect(cache.get('c')).to.equal(3);
      expect(cache.size).to.equal(2);
    });

    it('expires entries after TTL', async () => {
      const cache = new LruCache({ max: 10, ttl: 30 });
      cache.set('a', 1);
      expect(cache.get('a')).to.equal(1);
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(cache.get('a')).to.equal(undefined);
      expect(cache.has('a')).to.be.false;
    });

    it('disposes on eviction and overwrite', () => {
      const disposed = [];
      const cache = new LruCache({ max: 1, dispose: (value, key) => disposed.push([key, value]) });
      cache.set('a', 1);
      cache.set('a', 2);
      expect(disposed).to.deep.equal([['a', 1]]);
      cache.set('b', 3);
      expect(disposed).to.deep.equal([['a', 1], ['a', 2]]);
    });

    it('clear empties without disposing (owners destroy on the clear path)', () => {
      let disposed = 0;
      const cache = new LruCache({ max: 10, dispose: () => disposed++ });
      cache.set('a', 1);
      cache.clear();
      expect(cache.size).to.equal(0);
      expect(disposed).to.equal(0);
    });
  });

  describe('hand multipart encoder', () => {
    const fs = require('fs');
    const path = require('path');
    const nock = require('nock');

    afterEach(() => {
      nock.cleanAll();
    });

    it('orders fields then attachments with filenames in body', async () => {
      const scope = nock('http://example.com')
        .post('/upload', body => {
          const a = body.indexOf('first');
          const b = body.indexOf('second');
          const c = body.indexOf('payload-bytes');
          return a !== -1 && b !== -1 && c !== -1 && a < b && b < c &&
            body.includes('filename="data.bin"') && body.includes('name="first"');
        })
        .reply(200, { ok: true });

      const response = await nklient.post('http://example.com/upload')
        .multipart({ first: '1', second: '2' })
        .attach('file', Buffer.from('payload-bytes'), 'data.bin')
        .exec();

      expect(response.statusCode).to.equal(200);
      expect(scope.isDone()).to.be.true;
    });

    it('streams large attachments intact (backpressure path)', async () => {
      const tmpFile = path.join(__dirname, 'test-big-upload.txt');
      const big = '0123456789abcdef'.repeat(4096); // 64KB > highWaterMark
      fs.writeFileSync(tmpFile, big);
      try {
        const scope = nock('http://example.com')
          .post('/upload', body => body.includes('0123456789abcdef') && body.includes('filename="big.txt"'))
          .reply(200, { ok: true });

        const response = await nklient.post('http://example.com/upload')
          .attach('file', fs.createReadStream(tmpFile), 'big.txt')
          .exec();

        expect(response.statusCode).to.equal(200);
        expect(scope.isDone()).to.be.true;
      } finally {
        if (fs.existsSync(tmpFile)) {
          fs.unlinkSync(tmpFile);
        }
      }
    });
  });
});
