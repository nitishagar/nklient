/* eslint-disable no-unused-expressions */
const { expect } = require('chai');
const nock = require('nock');
const nklient = require('../index');

// S3 redirect-security guards (PLAN S3a+S3b): downgrade guard, private-network
// guard, loop detection, domain allowlist/blocklist, plus error-class units.
describe('Redirect Security (S3)', () => {
  afterEach(() => {
    nock.cleanAll();
  });

  describe('Error classes', () => {
    it('exposes typed redirect-security errors', () => {
      const errors = require('../dist/errors');
      const cases = [
        ['ProtocolDowngradeError', 'PROTOCOL_DOWNGRADE', 'HTTPS to HTTP redirect blocked'],
        ['PrivateNetworkError', 'PRIVATE_NETWORK', 'private network blocked'],
        ['RedirectLoopError', 'REDIRECT_LOOP', 'Redirect loop detected'],
        ['UnauthorizedDomainError', 'UNAUTHORIZED_DOMAIN', 'unauthorized domain'],
        ['BlockedDomainError', 'BLOCKED_DOMAIN', 'blocked domain']
      ];
      for (const [name, code, snippet] of cases) {
        const err = new errors[name]('http://example.com/target');
        expect(err.name).to.equal(name);
        expect(err.code).to.equal(code);
        expect(err.message).to.include(snippet);
        expect(err.redirectUrl).to.equal('http://example.com/target');
        expect(err).to.be.instanceOf(errors.NklientError);
        expect(err).to.be.instanceOf(Error);
      }
    });
  });

  describe('Protocol downgrade guard', () => {
    it('allows https -> https redirects by default', async () => {
      nock('https://a.example.com').get('/').reply(302, null, { Location: 'https://b.example.com/' });
      nock('https://b.example.com').get('/').reply(200, { ok: true });

      const response = await nklient.get('https://a.example.com/').exec();
      expect(response.statusCode).to.equal(200);
      expect(response.body).to.deep.equal({ ok: true });
    });

    it('allows http -> http redirects by default', async () => {
      nock('http://example.com').get('/').reply(302, null, { Location: 'http://other.com/' });
      nock('http://other.com').get('/').reply(200, { ok: true });

      const response = await nklient.get('http://example.com/').exec();
      expect(response.statusCode).to.equal(200);
    });

    it('blocks https -> http via createClient default config', async () => {
      const client = nklient.createClient({});
      expect(client.config.allowHttpsToHttp).to.be.false;
      nock('https://secure.example.com').get('/').reply(302, null, { Location: 'http://insecure.example.com/' });

      try {
        await client.get('https://secure.example.com/').exec();
        expect.fail('Should have thrown PROTOCOL_DOWNGRADE');
      } catch (err) {
        expect(err.code).to.equal('PROTOCOL_DOWNGRADE');
      }
    });

    it('honours allowHttpsToHttp from createClient config', async () => {
      const client = nklient.createClient({ allowHttpsToHttp: true });
      nock('https://secure.example.com').get('/').reply(302, null, { Location: 'http://insecure.example.com/' });
      nock('http://insecure.example.com').get('/').reply(200, { ok: true });

      const response = await client.get('https://secure.example.com/').exec();
      expect(response.body).to.deep.equal({ ok: true });
    });

    it('rejects non-array allowedDomains/blockedDomains', () => {
      expect(() => nklient.get('http://example.com/').allowedDomains('example.com')).to.throw(TypeError);
      expect(() => nklient.get('http://example.com/').blockedDomains('evil.com')).to.throw(TypeError);
    });
  });

  describe('Private-network guard', () => {
    const literals = [
      'http://127.0.0.1/x',
      'http://10.0.0.5/x',
      'http://172.16.0.9/x',
      'http://192.168.0.1/x',
      'http://foo.localhost/x',
      'http://[::1]/x',
      'http://[fe80::1]/x',
      'http://[fd00::1]/x',
      'http://[::ffff:10.1.2.3]/x'
    ];

    for (const target of literals) {
      it(`blocks cross-host redirect to ${target} by default`, async () => {
        nock('http://example.com').get('/').reply(302, null, { Location: target });

        try {
          await nklient.get('http://example.com/').exec();
          expect.fail('Should have thrown PRIVATE_NETWORK');
        } catch (err) {
          expect(err.name).to.equal('PrivateNetworkError');
          expect(err.code).to.equal('PRIVATE_NETWORK');
          expect(err.message).to.include('private network blocked');
        }
      });
    }

    it('allows same-host localhost hops (relative redirects stay on host)', async () => {
      nock('http://localhost').get('/').reply(302, null, { Location: '/inner' });
      nock('http://localhost').get('/inner').reply(200, { ok: true });

      const response = await nklient.get('http://localhost/').exec();
      expect(response.body).to.deep.equal({ ok: true });
    });

    it('allows cross-host private redirects when opted out', async () => {
      nock('http://example.com').get('/').reply(302, null, { Location: 'http://127.0.0.1/x' });
      nock('http://127.0.0.1').get('/x').reply(200, { ok: true });

      const response = await nklient.get('http://example.com/').blockPrivateNetworks(false).exec();
      expect(response.body).to.deep.equal({ ok: true });
    });

    it('honours blockPrivateNetworks from createClient config', async () => {
      const client = nklient.createClient({ blockPrivateNetworks: false });
      nock('http://example.com').get('/').reply(302, null, { Location: 'http://10.9.9.9/x' });
      nock('http://10.9.9.9').get('/x').reply(200, { ok: true });

      const response = await client.get('http://example.com/').exec();
      expect(response.body).to.deep.equal({ ok: true });
    });

    it('treats public hostnames as non-private (no DNS lookups)', async () => {
      nock('http://example.com').get('/').reply(302, null, { Location: 'http://public.example.net/' });
      nock('http://public.example.net').get('/').reply(200, { ok: true });

      const response = await nklient.get('http://example.com/').exec();
      expect(response.statusCode).to.equal(200);
    });
  });

  describe('Loop detection', () => {
    it('detects direct self-redirects', async () => {
      nock('http://example.com').get('/loop').reply(302, null, { Location: 'http://example.com/loop' });

      try {
        await nklient.get('http://example.com/loop').exec();
        expect.fail('Should have thrown REDIRECT_LOOP');
      } catch (err) {
        expect(err.name).to.equal('RedirectLoopError');
        expect(err.code).to.equal('REDIRECT_LOOP');
        expect(err.message).to.include('Redirect loop detected');
        expect(err.redirectUrl).to.equal('http://example.com/loop');
      }
    });

    it('still enforces maxRedirects on non-looping chains', async () => {
      nock('http://example.com').get('/r1').reply(302, null, { Location: 'http://example.com/r2' });
      nock('http://example.com').get('/r2').reply(302, null, { Location: 'http://example.com/r3' });

      try {
        await nklient.get('http://example.com/r1').maxRedirects(1).exec();
        expect.fail('Should have exceeded max redirects');
      } catch (err) {
        expect(err.code).to.equal('ERR_MAX_REDIRECTS');
      }
    });
  });

  describe('Domain lists', () => {
    it('blocklist wins over allowlist', async () => {
      nock('http://example.com').get('/').reply(302, null, { Location: 'http://sub.trusted.com/' });

      try {
        await nklient
          .get('http://example.com/')
          .allowedDomains(['trusted.com'])
          .blockedDomains(['sub.trusted.com'])
          .exec();
        expect.fail('Should have thrown BLOCKED_DOMAIN');
      } catch (err) {
        expect(err.name).to.equal('BlockedDomainError');
        expect(err.code).to.equal('BLOCKED_DOMAIN');
      }
    });

    it('allows subdomains of allowlisted domains', async () => {
      nock('http://example.com').get('/').reply(302, null, { Location: 'http://sub.trusted.com/' });
      nock('http://sub.trusted.com').get('/').reply(200, { ok: true });

      const response = await nklient
        .get('http://example.com/')
        .allowedDomains(['trusted.com'])
        .exec();
      expect(response.body).to.deep.equal({ ok: true });
    });

    it('blocks subdomains of blocklisted domains', async () => {
      nock('http://example.com').get('/').reply(302, null, { Location: 'http://evil.bad.com/' });

      try {
        await nklient.get('http://example.com/').blockedDomains(['bad.com']).exec();
        expect.fail('Should have thrown BLOCKED_DOMAIN');
      } catch (err) {
        expect(err.code).to.equal('BLOCKED_DOMAIN');
      }
    });

    it('does not match sibling domains sharing a suffix', async () => {
      nock('http://example.com').get('/').reply(302, null, { Location: 'http://eviltrusted.com/' });

      try {
        await nklient.get('http://example.com/').allowedDomains(['trusted.com']).exec();
        expect.fail('Should have thrown UNAUTHORIZED_DOMAIN');
      } catch (err) {
        expect(err.code).to.equal('UNAUTHORIZED_DOMAIN');
      }
    });

    it('empty lists mean no filtering', async () => {
      nock('http://example.com').get('/').reply(302, null, { Location: 'http://anywhere.example/' });
      nock('http://anywhere.example').get('/').reply(200, { ok: true });

      const response = await nklient
        .get('http://example.com/')
        .allowedDomains([])
        .blockedDomains([])
        .exec();
      expect(response.statusCode).to.equal(200);
    });

    it('domain lists apply to redirect targets only, not the initial request', async () => {
      nock('http://example.com').get('/direct').times(2).reply(200, { ok: true });

      const allowed = await nklient
        .get('http://example.com/direct')
        .allowedDomains(['other.com'])
        .exec();
      expect(allowed.statusCode).to.equal(200);

      const blocked = await nklient
        .get('http://example.com/direct')
        .blockedDomains(['example.com'])
        .exec();
      expect(blocked.statusCode).to.equal(200);
    });

    it('honours domain lists from createClient config and request() options', async () => {
      const client = nklient.createClient({ blockedDomains: ['evil.com'] });
      expect(client.config.blockedDomains).to.deep.equal(['evil.com']);
      expect(client.config.allowedDomains).to.deep.equal([]);

      nock('http://example.com').get('/').reply(302, null, { Location: 'http://evil.com/' });
      try {
        await client.get('http://example.com/').exec();
        expect.fail('Should have thrown BLOCKED_DOMAIN');
      } catch (err) {
        expect(err.code).to.equal('BLOCKED_DOMAIN');
      }

      nock('http://example.com').get('/o').reply(302, null, { Location: 'http://evil.com/' });
      nock('http://evil.com').get('/').reply(200, { ok: true });
      const response = await client
        .request({ uri: 'http://example.com/o', method: 'GET', blockedDomains: [] })
        .exec();
      expect(response.body).to.deep.equal({ ok: true });
    });
  });
});
