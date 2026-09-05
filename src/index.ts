import * as http from 'http';
import * as https from 'https';
import * as zlib from 'zlib';
import { PassThrough } from 'stream';
import * as querystring from 'querystring';
import { LruCache } from './util/lru-cache';
import { HttpProxyAgent } from 'http-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { urlCache } from './util/url-cache';
import { addQueryToUrl } from './util/query-builder';
import ConfigLoader from './config/ConfigLoader';
import { globalCookieJar, CookieJar } from './cookie/globalCookieJar';
import { MultipartBody } from './util/multipart';
import { TimeoutError, RetryExhaustedError, AbortError, MaxRedirectsError, ResponseTooLargeError, HttpStatusError, ProtocolDowngradeError, PrivateNetworkError, RedirectLoopError, UnauthorizedDomainError, BlockedDomainError } from './errors';
import {
  ClientConfig,
  RequestConfig,
  NklientResponse,
  RequestInterceptor,
  ResponseInterceptor,
  InterceptorArrays,
  DownloadProgress
} from './types';

// Global connection pool with keep-alive. HTTPS enforces TLS >= 1.2 by default (S3).
const agents = {
  http: new http.Agent({ keepAlive: true, maxSockets: 50 }),
  https: new https.Agent({ keepAlive: true, maxSockets: 50, minVersion: 'TLSv1.2' })
};

// Proxy agent cache with automatic eviction (zero-dep hand LRU:
// max-capacity eviction, TTL expiry, destroy-on-dispose incl. overwrite)
class ProxyAgentCache {
  private cache: LruCache<http.Agent | https.Agent>;

  constructor(options: { maxSize?: number; ttl?: number } = {}) {
    this.cache = new LruCache<http.Agent | https.Agent>({
      max: options.maxSize || 100,
      ttl: options.ttl || 1000 * 60 * 5,
      dispose: (value: http.Agent | https.Agent) => {
        if (value && typeof value.destroy === 'function') {
          value.destroy();
        }
      }
    });
  }

  get(key: string): http.Agent | https.Agent | undefined {
    return this.cache.get(key);
  }

  set(key: string, agent: http.Agent | https.Agent): void {
    this.cache.set(key, agent);
  }

  has(key: string): boolean {
    return this.cache.has(key);
  }

  clear(): void {
    this.cache.forEach(agent => {
      if (agent && typeof agent.destroy === 'function') {
        agent.destroy();
      }
    });
    this.cache.clear();
  }

  get size(): number {
    return this.cache.size;
  }
}

const proxyAgents = new ProxyAgentCache();

// Helper: abort-aware sleep for retry backoff. Rejects AbortError promptly if
// the signal fires mid-sleep instead of sleeping the full delay.
function sleepWithSignal(delay: number, signal: AbortSignal | null | undefined): Promise<void> {
  if (!signal) {
    return new Promise(resolve => setTimeout(resolve, delay));
  }
  if (signal.aborted) {
    return Promise.reject(new AbortError());
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delay);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

// Join a base URL and a relative path with exactly one slash between
// them, so 'http://h/api' + 'users' and 'http://h/api/' + '/users' both
// resolve under /api. Absolute `uri` values never reach here (exec
// checks for the http prefix first).
function joinBaseUrl(base: string, uri: string): string {
  const left = base.endsWith('/') ? base.slice(0, -1) : base;
  const right = uri.startsWith('/') ? uri : `/${uri}`;
  return `${left}${right}`;
}

// True when a redirect crosses an origin boundary (scheme, hostname or
// effective port, with default ports normalized): credentials must not
// follow. Hostnames compare normalized (case, brackets, trailing dot).
function redirectChangesOrigin(from: URL, to: URL): boolean {
  if (from.protocol !== to.protocol) {
    return true;
  }
  if (normalizeHostname(from.hostname) !== normalizeHostname(to.hostname)) {
    return true;
  }
  const effectivePort = (url: URL): string => {
    if (url.port) {
      return url.port;
    }
    return url.protocol === 'https:' ? '443' : '80';
  };
  return effectivePort(from) !== effectivePort(to);
}

// Case-insensitive request-header presence check (user- or
// interceptor-supplied headers may use any casing).
function hasHeader(headers: Record<string, string>, name: string): boolean {
  const want = name.toLowerCase();
  return Object.keys(headers).some(key => key.toLowerCase() === want);
}

// Case-insensitive request-header removal. Returns true when removed.
function deleteHeader(headers: Record<string, string>, name: string): boolean {
  const want = name.toLowerCase();
  const hit = Object.keys(headers).find(key => key.toLowerCase() === want);
  if (hit !== undefined) {
    delete headers[hit];
    return true;
  }
  return false;
}

// --- Redirect-security helpers (S3) ---
// Pure-URL checks only: no DNS resolution. DNS-based guards would resolve
// through the real resolver while nock intercepts http.request, which breaks
// mocked tests (and adds latency/flakes); hostname literals are sufficient
// for the SSRF downgrade/private-network guards.

// Lowercase, strip one trailing dot and IPv6 brackets ("[::1]" -> "::1").
function normalizeHostname(host: string): string {
  let h = host.toLowerCase().trim();
  if (h.startsWith('[') && h.endsWith(']')) {
    h = h.slice(1, -1);
  }
  if (h.endsWith('.')) {
    h = h.slice(0, -1);
  }
  return h;
}

function isIPv4Literal(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) {
    return false;
  }
  // Dotted-decimal only (leading zeros read as decimal); hex/octal/single-int
  // forms are out of scope and treated as plain hostnames (public).
  return parts.every(p => /^\d{1,3}$/.test(p) && Number(p) <= 255);
}

function isIPv4Private(host: string): boolean {
  const parts = host.split('.').map(Number);
  const [a, b] = parts;
  if (a === 10 || a === 127 || (a === 0)) {
    return true; // 10/8, 127/8 loopback, 0/8 unspecified
  }
  if (a === 192 && b === 168) {
    return true; // 192.168/16
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true; // 172.16/12
  }
  if (a === 169 && b === 254) {
    return true; // 169.254/16 link-local
  }
  return false;
}

// True for localhost, RFC 1918 / loopback / link-local / unspecified IP
// literals and IPv4-mapped IPv6 literals. Plain hostnames are NEVER treated
// as private (no DNS lookups by design).
function isPrivateHostname(hostname: string): boolean {
  const h = normalizeHostname(hostname);
  if (h === 'localhost' || h.endsWith('.localhost')) {
    return true;
  }
  if (isIPv4Literal(h)) {
    return isIPv4Private(h);
  }
  if (h.includes(':')) {
    // IPv4-mapped IPv6 literal in non-normalized form, e.g. ::ffff:192.168.1.1
    const tail = h.slice(h.lastIndexOf(':') + 1);
    if (isIPv4Literal(tail)) {
      return isIPv4Private(tail);
    }
    // WHATWG URL serializes mapped literals as hex, e.g. ::ffff:a01:203 for
    // ::ffff:10.1.2.3 — decode the low 32 bits back to IPv4.
    if (h.startsWith('::ffff:')) {
      const groups = h.slice('::ffff:'.length).split(':');
      if (groups.length === 2 && groups.every(g => /^[0-9a-f]{1,4}$/.test(g))) {
        const words = groups.map(g => parseInt(g, 16));
        const bytes = [(words[0] >> 8) & 0xff, words[0] & 0xff, (words[1] >> 8) & 0xff, words[1] & 0xff];
        return isIPv4Private(bytes.join('.'));
      }
      return false;
    }
    if (h === '::1' || h === '::') {
      return true; // loopback / unspecified
    }
    const firstGroup = h.split(':')[0];
    if (firstGroup.startsWith('fc') || firstGroup.startsWith('fd')) {
      return true; // fc00::/7 unique-local
    }
    if (/^fe[89ab]/.test(firstGroup)) {
      return true; // fe80::/10 link-local
    }
  }
  return false;
}

// Exact-or-subdomain match, case-insensitive ("sub.trusted.com" matches
// "trusted.com"; "eviltrusted.com" does not).
function matchesDomain(hostname: string, patterns: string[]): boolean {
  const h = normalizeHostname(hostname);
  return patterns.some(raw => {
    const p = normalizeHostname(raw);
    if (!p) {
      return false;
    }
    return h === p || h.endsWith(`.${p}`);
  });
}

// Global interceptors (used by nklient.get/post/etc directly)
const globalInterceptors: InterceptorArrays = {
  request: [],
  response: []
};

// Helper: create an interceptor manager bound to a specific interceptor array
function createInterceptorManager(arrays: InterceptorArrays) {
  return {
    request: {
      use(interceptor: RequestInterceptor): number {
        arrays.request.push(interceptor);
        return arrays.request.length - 1;
      },
      eject(id: number): void {
        if (id >= 0 && id < arrays.request.length) {
          arrays.request[id] = null;
          const nullCount = arrays.request.filter(i => i === null).length;
          if (nullCount > 3) {
            arrays.request = arrays.request.filter(i => i !== null);
          }
        }
      }
    },
    response: {
      use(interceptor: ResponseInterceptor): number {
        arrays.response.push(interceptor);
        return arrays.response.length - 1;
      },
      eject(id: number): void {
        if (id >= 0 && id < arrays.response.length) {
          arrays.response[id] = null;
          const nullCount = arrays.response.filter(i => i === null).length;
          if (nullCount > 3) {
            arrays.response = arrays.response.filter(i => i !== null);
          }
        }
      }
    }
  };
}

// RequestWrapper class for fluent API
class RequestWrapper {
  method: string;
  uri: string | undefined;
  config: Partial<ClientConfig>;
  _jar: CookieJar | null;
  _headers: Record<string, string>;
  _query: Record<string, any> | null;
  _body: string | Buffer | null;
  _json: any;
  _form: Record<string, any> | null;
  _proxy: string | null;
  _agent: http.Agent | https.Agent | null;
  _retry: ClientConfig['retry'] | null;
  _maxRedirects: number;
  _encoding: BufferEncoding | null;
  _stream: boolean;
  _rejectUnauthorized: boolean;
  _onDownloadProgress: ((progress: DownloadProgress) => void) | null;
  _maxResponseSize: number | null;
  _timeout: number;
  _followRedirects: boolean;
  _decompress: boolean;
  _allowHttpsToHttp: boolean;
  _blockPrivateNetworks: boolean;
  _allowedDomains: string[];
  _blockedDomains: string[];
  _cookies: string | Record<string, string> | null;
  _signal: AbortSignal | null;
  _validateStatus: ((status: number) => boolean) | null;
  _multipartFields: Record<string, any> | null;
  _attachments: { field: string; value: Buffer | NodeJS.ReadableStream; filename: string }[];
  private interceptors: InterceptorArrays;

  constructor(
    method: string,
    uri: string | undefined,
    config: Partial<ClientConfig> = {},
    jar: CookieJar | null = null,
    interceptors: InterceptorArrays = globalInterceptors
  ) {
    this.method = method;
    this.uri = uri;
    this.config = config;
    this._jar = jar || (config.cookies ? globalCookieJar : null);
    this._headers = {};
    this._query = null;
    this._body = null;
    this._json = null;
    this._form = null;
    this._proxy = null;
    this._agent = null;
    this._retry = (config as ClientConfig).retry || null;
    this._maxRedirects = config.maxRedirects !== undefined ? config.maxRedirects : 5;
    this._encoding = 'utf8';
    this._stream = false;
    this._rejectUnauthorized = config.rejectUnauthorized !== undefined ? config.rejectUnauthorized : true;
    this._onDownloadProgress = null;
    this._maxResponseSize = null;
    this._timeout = config.timeout ?? 30000;
    this._followRedirects = config.followRedirects !== undefined ? config.followRedirects : true;
    this._decompress = config.decompress !== undefined ? config.decompress : true;
    this._allowHttpsToHttp = config.allowHttpsToHttp !== undefined ? config.allowHttpsToHttp : false;
    this._blockPrivateNetworks = config.blockPrivateNetworks !== undefined ? config.blockPrivateNetworks : true;
    this._allowedDomains = config.allowedDomains ? [...config.allowedDomains] : [];
    this._blockedDomains = config.blockedDomains ? [...config.blockedDomains] : [];
    this._cookies = null;
    this._signal = null;
    this._validateStatus = null;
    this._multipartFields = null;
    this._attachments = [];
    this.interceptors = interceptors;
  }

  headers(name: string | Record<string, string>, value?: string): this {
    if (typeof name === 'string' && value !== undefined) {
      this._headers[name] = value;
    } else if (typeof name === 'object') {
      Object.assign(this._headers, name);
    }
    return this;
  }

  body(data: string | Buffer): this {
    this._body = data;
    return this;
  }

  timeout(ms: number | { connect?: number; response?: number; overall?: number }): this {
    if (typeof ms === 'number') {
      if (ms < 0 || !Number.isFinite(ms)) {
        throw new RangeError('timeout must be a finite number >= 0 (0 disables timeout)');
      }
      this._timeout = ms;
    } else {
      for (const key of ['connect', 'response', 'overall'] as const) {
        const v = (ms as any)[key];
        if (v !== undefined && (v < 0 || (typeof v === 'number' && !Number.isFinite(v)))) {
          throw new RangeError(`timeout.${key} must be a finite number >= 0`);
        }
      }
      // Store the overall/connect/response values; _makeRequest will handle granularity
      this._timeout = ms.overall || ms.connect || ms.response || this._timeout;
      (this as any)._timeoutOptions = ms;
    }
    return this;
  }

  query(params: Record<string, any>): this {
    this._query = params;
    return this;
  }

  form(data: Record<string, any>): this {
    this._form = data;
    return this;
  }

  json(data: any): this {
    this._json = data;
    return this;
  }

  proxy(proxyUrl: string): this {
    this._proxy = proxyUrl;
    return this;
  }

  agent(agent: http.Agent | https.Agent): this {
    this._agent = agent;
    return this;
  }

  jar(jar: CookieJar): this {
    this._jar = jar;
    return this;
  }

  noJar(): this {
    this._jar = null;
    return this;
  }

  cookies(cookies: string | Record<string, string>): this {
    if (!this.uri) {
      throw new Error('URI must be set before adding cookies');
    }
    if (typeof cookies === 'object') {
      // Validate cookie names/values
      for (const key of Object.keys(cookies)) {
        if (/[\r\n]/.test(key) || /[\r\n]/.test(String(cookies[key]))) {
          throw new Error('Failed to set cookies: invalid characters in cookie name or value');
        }
      }
    }
    this._cookies = cookies;
    return this;
  }

  retry(options: ClientConfig['retry'] | Partial<ClientConfig['retry']>): this {
    const opts = options as Partial<ClientConfig['retry']>;
    if (opts.attempts !== undefined && (opts.attempts < 0 || (typeof opts.attempts === 'number' && !Number.isFinite(opts.attempts)))) {
      throw new RangeError('retry.attempts must be a finite number >= 0 (0/1 = single attempt)');
    }
    if (opts.delay !== undefined && (opts.delay < 0 || (typeof opts.delay === 'number' && !Number.isFinite(opts.delay)))) {
      throw new RangeError('retry.delay must be a finite number >= 0 (0 = no delay)');
    }
    this._retry = options as ClientConfig['retry'];
    return this;
  }

  maxRedirects(count: number): this {
    if (count < 0 || (typeof count === 'number' && !Number.isFinite(count))) {
      throw new RangeError('maxRedirects must be a finite number >= 0 (0 disables following redirects)');
    }
    this._maxRedirects = count;
    return this;
  }

  encoding(enc: BufferEncoding | null): this {
    this._encoding = enc;
    return this;
  }

  stream(): this {
    this._stream = true;
    return this;
  }

  rejectUnauthorized(value: boolean): this {
    this._rejectUnauthorized = value;
    return this;
  }

  // S3 redirect-security guards. Defaults are secure: HTTPS->HTTP downgrades
  // and cross-host redirects to private-network literals are blocked; domain
  // lists are empty (no filtering). All guards apply to redirect targets
  // only, never to the initial request URL.
  allowHttpsToHttp(value: boolean): this {
    this._allowHttpsToHttp = value;
    return this;
  }

  blockPrivateNetworks(value: boolean): this {
    this._blockPrivateNetworks = value;
    return this;
  }

  allowedDomains(domains: string[]): this {
    if (!Array.isArray(domains)) {
      throw new TypeError('allowedDomains must be an array of hostnames');
    }
    this._allowedDomains = [...domains];
    return this;
  }

  blockedDomains(domains: string[]): this {
    if (!Array.isArray(domains)) {
      throw new TypeError('blockedDomains must be an array of hostnames');
    }
    this._blockedDomains = [...domains];
    return this;
  }

  onDownloadProgress(fn: (progress: DownloadProgress) => void): this {
    this._onDownloadProgress = fn;
    return this;
  }

  maxResponseSize(size: number): this {
    if (size < 0 || (typeof size === 'number' && !Number.isFinite(size))) {
      throw new RangeError('maxResponseSize must be a finite number >= 0 (0 means no limit)');
    }
    this._maxResponseSize = size;
    return this;
  }

  signal(abortSignal: AbortSignal): this {
    this._signal = abortSignal;
    return this;
  }

  // Opt-in status gate (axios-style validateStatus). Unset by default,
  // which preserves resolve-every-status behavior. When set, a `false`
  // return rejects HttpStatusError (ERR_HTTP_STATUS) — never retried.
  validateStatus(fn: (status: number) => boolean): this {
    if (typeof fn !== 'function') {
      throw new TypeError('validateStatus must be a function');
    }
    this._validateStatus = fn;
    return this;
  }

  auth(username: string, password: string): this {
    const encoded = Buffer.from(`${username}:${password}`).toString('base64');
    this._headers.Authorization = `Basic ${encoded}`;
    return this;
  }

  bearerToken(token: string): this {
    this._headers.Authorization = `Bearer ${token}`;
    return this;
  }

  multipart(fields: Record<string, any>): this {
    this._multipartFields = fields;
    return this;
  }

  attach(field: string, value: Buffer | NodeJS.ReadableStream, filename: string): this {
    this._attachments.push({ field, value, filename });
    return this;
  }

  async exec(): Promise<NklientResponse> {
    if (!this.uri) {
      throw new Error('URI is required');
    }

    // Build full URL with base URL if configured
    let fullUrl = this.uri;
    if (this.config.baseUrl && !this.uri.startsWith('http')) {
      fullUrl = joinBaseUrl(this.config.baseUrl, this.uri);
    }

    // Add query parameters
    if (this._query) {
      fullUrl = addQueryToUrl(fullUrl, this._query);
    }

    // Prepare headers
    const headers: Record<string, string> = Object.assign(
      {},
      (this.config as ClientConfig).defaultHeaders,
      this._headers
    );

    // Check if already aborted
    if (this._signal?.aborted) {
      throw new AbortError();
    }

    // Prepare body
    let body: string | Buffer | undefined = this._body || undefined;
    let formData: MultipartBody | null = null;

    if (this._multipartFields || this._attachments.length > 0) {
      formData = new MultipartBody();
      if (this._multipartFields) {
        for (const [key, value] of Object.entries(this._multipartFields)) {
          formData.append(key, value);
        }
      }
      for (const attachment of this._attachments) {
        formData.append(attachment.field, attachment.value, { filename: attachment.filename });
      }
      Object.assign(headers, formData.getHeaders());
      // Don't set body here — formData will be piped to the request
    } else if (this._json) {
      body = JSON.stringify(this._json);
      headers['Content-Type'] = 'application/json';
    } else if (this._form) {
      body = querystring.stringify(this._form);
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
    }

    // Add cookies if jar is available
    if (this._jar) {
      try {
        const cookies = await getCookiesHelper(fullUrl, this._jar);
        if (cookies && cookies.length > 0) {
          headers.Cookie = cookies.map((c: any) => c.cookieString()).join('; ');
        }
      } catch (_err) {
        // Ignore cookie errors
      }
    }

    // Apply request interceptors
    let requestConfig: RequestConfig = {
      method: this.method,
      uri: fullUrl,
      headers,
      body,
      formData: formData || undefined,
      timeout: this._timeout,
      maxRedirects: this._maxRedirects,
      followRedirects: this._followRedirects,
      decompress: this._decompress,
      rejectUnauthorized: this._rejectUnauthorized
    };

    for (const interceptor of this.interceptors.request) {
      if (interceptor) {
        requestConfig = await interceptor(requestConfig);
      }
    }

    // Make the actual request (with retry logic if configured)
    const retryConfig = this._retry;
    const maxAttempts = retryConfig?.attempts || 1;
    const retryDelay = retryConfig?.delay ?? 1000;
    const backoffMultiplier = retryConfig?.backoffMultiplier || 2;
    const maxDelay = retryConfig?.maxDelay || 30000;
    const retryOnStatusCodes = retryConfig?.retryOnStatusCodes || [408, 429, 500, 502, 503, 504];

    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      // Check abort signal before each attempt
      if (this._signal?.aborted) {
        throw new AbortError();
      }

      try {
        const response = await this._makeRequest(requestConfig);

        // Check if status code is retryable
        if (maxAttempts > 1 && retryOnStatusCodes.includes(response.statusCode)) {
          if (attempt < maxAttempts) {
            // Wait before retrying
            const delay = Math.min(retryDelay * Math.pow(backoffMultiplier, attempt - 1), maxDelay);
            await sleepWithSignal(delay, this._signal);
            lastError = new Error(`Server responded with ${response.statusCode}`);
            continue;
          }
          // Last attempt still returned a retryable status - throw
          throw new RetryExhaustedError(
            maxAttempts,
            new Error(`Server responded with ${response.statusCode}`)
          );
        }

        // Apply response interceptors
        let finalResponse = response;
        for (const interceptor of this.interceptors.response) {
          if (interceptor) {
            finalResponse = await interceptor(finalResponse);
          }
        }

        // Opt-in status validation (default: resolve every status).
        // Runs last so interceptors still observe the final response.
        if (this._validateStatus && !this._validateStatus(finalResponse.statusCode)) {
          throw new HttpStatusError(finalResponse.statusCode, finalResponse);
        }

        return finalResponse;
      } catch (err) {
        // If aborted, throw AbortError immediately (don't retry)
        if ((err as any)?.name === 'AbortError' || this._signal?.aborted) {
          throw new AbortError();
        }

        // Status validation failures are final: never retried, never wrapped.
        if ((err as any)?.name === 'HttpStatusError') {
          throw err;
        }

        lastError = err as Error;

        // Don't retry on the last attempt
        if (attempt >= maxAttempts) {
          // If retry was configured (more than 1 attempt) and all failed, throw RetryExhaustedError
          if (maxAttempts > 1) {
            throw new RetryExhaustedError(maxAttempts, lastError);
          }
          throw lastError;
        }

        // Wait before retrying on network errors
        const delay = Math.min(retryDelay * Math.pow(backoffMultiplier, attempt - 1), maxDelay);
        await sleepWithSignal(delay, this._signal);
      }
    }

    // Should never reach here, but TypeScript needs it
    throw lastError || new Error('Unexpected retry state');
  }

  private _makeRequest(config: RequestConfig, redirectCount = 0, visited?: Set<string>): Promise<NklientResponse> {
    return new Promise((resolve, reject) => {
      const urlObj = urlCache.get(config.uri);
      const protocol = urlObj.protocol.replace(':', '');

      // Select appropriate HTTP module
      let httpModule: typeof http | typeof https;
      if (protocol === 'https') {
        httpModule = https;
      } else {
        httpModule = http;
      }

      // S3: warn when TLS verification is off. Log-only (never throws) so
      // existing call shapes keep working; production additionally logs an
      // error. HTTPS-only: the flag is meaningless for plain HTTP.
      if (protocol === 'https' && config.rejectUnauthorized === false) {
        console.warn('Warning: SSL certificate verification disabled. Connections are vulnerable to man-in-the-middle attacks.');
        if (process.env.NODE_ENV === 'production') {
          console.error('CRITICAL: SSL verification disabled in production environment. Connections are not secure.');
        }
      }

      const requestOptions: https.RequestOptions = {
        method: config.method,
        hostname: urlObj.hostname,
        port: urlObj.port || (protocol === 'https' ? 443 : 80),
        path: urlObj.pathname + urlObj.search,
        headers: config.headers,
        agent: this._agent || (agents as any)[protocol] || agents.http,
        rejectUnauthorized: config.rejectUnauthorized
      };

      // S3: enforce TLS >= 1.2 on real TLS connections. Nock ignores unknown
      // request options, so mocked unit tests are unaffected.
      if (protocol === 'https') {
        (requestOptions as any).minVersion = 'TLSv1.2';
      }

      if (this._proxy) {
        const proxyKey = `${this._proxy}:${protocol}`;
        if (proxyAgents.has(proxyKey)) {
          requestOptions.agent = proxyAgents.get(proxyKey);
        } else {
          let proxyAgent: http.Agent | https.Agent;
          if (protocol === 'https') {
            proxyAgent = new HttpsProxyAgent(this._proxy);
          } else {
            proxyAgent = new HttpProxyAgent(this._proxy);
          }
          proxyAgents.set(proxyKey, proxyAgent);
          requestOptions.agent = proxyAgent;
        }
      }

      if (config.body && !config.formData && !hasHeader(config.headers, 'content-length')) {
        // Known-length buffered bodies go out with Content-Length. Without
        // it Node frames the body chunked, which strict servers (Node
        // llhttp included) reject with 400 on GET/DELETE. Set here — after
        // interceptors ran (body is final) but before the request is
        // created (headers are snapshotted at construction).
        config.headers['Content-Length'] = String(Buffer.byteLength(config.body));
      }

      // Wire up abort signal
      const abortHandler = () => {
        req.destroy();
        reject(new AbortError());
      };
      if (this._signal) {
        if (this._signal.aborted) {
          reject(new AbortError());
          return;
        }
        this._signal.addEventListener('abort', abortHandler, { once: true });
      }

      const req = httpModule.request(requestOptions, res => {
        // Handle redirects
        if (config.followRedirects && [301, 302, 303, 307, 308].includes(res.statusCode!) && res.headers.location) {
          if (redirectCount >= config.maxRedirects) {
            reject(new MaxRedirectsError(redirectCount));
            return;
          }

          // Consume response to free up the socket
          res.resume();

          // Follow redirect
          const redirectUrl = urlCache.getWithBase(res.headers.location, config.uri);
          const target = redirectUrl.toString();
          // Visited-set is seeded with the normalized initial URL so a
          // redirect back to the start counts as a loop. The set is threaded
          // through recursion (never stored on `this`) so retry attempts each
          // start with a fresh chain.
          const seen = visited ?? new Set<string>([urlCache.get(config.uri).toString()]);

          // S3 redirect-security guards. Order: loop first (fail fast on
          // cycles), then protocol downgrade, private-network, domain
          // blocklist, domain allowlist. All apply to redirect targets only.
          if (seen.has(target)) {
            reject(new RedirectLoopError(target));
            return;
          }
          if (!this._allowHttpsToHttp && urlObj.protocol === 'https:' && redirectUrl.protocol === 'http:') {
            reject(new ProtocolDowngradeError(target));
            return;
          }
          // Same-hostname hops (e.g. relative redirects, or chains served
          // from localhost during integration tests) are exempt: the guard
          // targets cross-host pivots into private address space (SSRF).
          if (
            this._blockPrivateNetworks &&
            normalizeHostname(redirectUrl.hostname) !== normalizeHostname(urlObj.hostname) &&
            isPrivateHostname(redirectUrl.hostname)
          ) {
            reject(new PrivateNetworkError(target));
            return;
          }
          // Blocklist wins over allowlist; empty lists mean no filtering.
          if (this._blockedDomains.length > 0 && matchesDomain(redirectUrl.hostname, this._blockedDomains)) {
            reject(new BlockedDomainError(target));
            return;
          }
          if (this._allowedDomains.length > 0 && !matchesDomain(redirectUrl.hostname, this._allowedDomains)) {
            reject(new UnauthorizedDomainError(target));
            return;
          }
          // Method rewriting (curl/browser convention): 303 always becomes
          // GET (except HEAD), and POST becomes GET on 301/302. 307/308
          // preserve method and body. Rewritten hops drop the body and its
          // framing headers (a stale Content-Length with no body hangs).
          const followStatus = res.statusCode as number;
          if ((followStatus === 303 && config.method !== 'HEAD') ||
              ((followStatus === 301 || followStatus === 302) && config.method === 'POST')) {
            config.method = 'GET';
            config.body = undefined;
            config.formData = undefined;
            deleteHeader(config.headers, 'content-length');
            deleteHeader(config.headers, 'content-type');
          }
          // Never forward credentials to a different origin: strip
          // authorization, proxy credentials and explicit cookies when
          // scheme, hostname or effective port changes (browser-origin
          // semantics; jar-managed cookies are already per-URL).
          if (redirectChangesOrigin(urlObj, redirectUrl)) {
            deleteHeader(config.headers, 'authorization');
            deleteHeader(config.headers, 'proxy-authorization');
            deleteHeader(config.headers, 'cookie');
          }
          seen.add(target);
          config.uri = target;

          setImmediate(() => {
            this._makeRequest(config, redirectCount + 1, seen).then(resolve).catch(reject);
          });
          return;
        }

        // Setup decompression if needed
        let responseStream: NodeJS.ReadableStream = res;
        if (config.decompress && res.headers['content-encoding']) {
          const encoding = res.headers['content-encoding'];
          if (encoding.includes('gzip')) {
            responseStream = res.pipe(zlib.createGunzip());
          } else if (encoding.includes('deflate')) {
            responseStream = res.pipe(zlib.createInflate());
          } else if (encoding.includes('br')) {
            responseStream = res.pipe(zlib.createBrotliDecompress());
          }
        }

        // Streaming mode: resolve with the stream as body immediately
        if (this._stream) {
          // Pipe through a PassThrough so we always return a proper Readable
          const passThrough = new PassThrough();
          (responseStream as NodeJS.ReadableStream).pipe(passThrough);
          // Forward errors from source stream to passThrough
          (responseStream as NodeJS.ReadableStream).on('error', (err: Error) => {
            passThrough.destroy(err);
          });

          // Store cookies before resolving
          const cookiePromise = (this._jar && res.headers['set-cookie'])
            ? Promise.all(res.headers['set-cookie'].map(cookie =>
              setCookieHelper(cookie, config.uri, this._jar!).catch(() => {})
            ))
            : Promise.resolve();

          cookiePromise.then(() => {
            resolve({
              statusCode: res.statusCode!,
              headers: res.headers as NklientResponse['headers'],
              body: passThrough as any,
              data: passThrough as any,
              ok: res.statusCode! >= 200 && res.statusCode! < 300
            });
          });
          return;
        }

        // Buffered mode: collect chunks then resolve
        const chunks: Buffer[] = [];
        let totalSize = 0;

        responseStream.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
          totalSize += chunk.length;

          if (this._maxResponseSize && totalSize > this._maxResponseSize) {
            (responseStream as any).destroy();
            reject(new ResponseTooLargeError(this._maxResponseSize));
            return;
          }

          if (this._onDownloadProgress) {
            this._onDownloadProgress({
              loaded: totalSize,
              total: res.headers['content-length'] ? parseInt(res.headers['content-length']) : undefined
            });
          }
        });

        responseStream.on('end', () => {
          let body: any = Buffer.concat(chunks);

          if (this._encoding === null) {
            // Return raw buffer
          } else if (this._encoding) {
            body = body.toString(this._encoding);

            if (res.headers['content-type'] && res.headers['content-type'].includes('application/json')) {
              try {
                body = JSON.parse(body);
              } catch (_e) {
                // Keep as string if JSON parsing fails
              }
            }
          }

          // Store cookies if jar is available
          if (this._jar && res.headers['set-cookie']) {
            const setCookiePromises = res.headers['set-cookie'].map(cookie =>
              setCookieHelper(cookie, config.uri, this._jar!).catch(() => {})
            );
            Promise.all(setCookiePromises).then(() => {
              resolve({
                statusCode: res.statusCode!,
                headers: res.headers as NklientResponse['headers'],
                body,
                data: body,
                ok: res.statusCode! >= 200 && res.statusCode! < 300
              });
            });
          } else {
            resolve({
              statusCode: res.statusCode!,
              headers: res.headers as NklientResponse['headers'],
              body,
              data: body,
              ok: res.statusCode! >= 200 && res.statusCode! < 300
            });
          }
        });

        responseStream.on('error', (err: Error) => {
          reject(err);
        });
      });

      // Set timeout (supports granular timeouts via _timeoutOptions)
      const timeoutOpts = (this as any)._timeoutOptions;
      if (timeoutOpts) {
        // Connect timeout
        if (timeoutOpts.connect) {
          req.setTimeout(timeoutOpts.connect, () => {
            req.destroy();
            const err = new TimeoutError('Connect timeout');
            (err as any).code = 'ECONNABORTED';
            reject(err);
          });
        }
        // Overall timeout
        if (timeoutOpts.overall) {
          const overallTimer = setTimeout(() => {
            req.destroy();
            const err = new TimeoutError('Request timeout');
            (err as any).code = 'ETIMEDOUT';
            reject(err);
          }, timeoutOpts.overall);
          req.on('close', () => clearTimeout(overallTimer));
        }
        // Response timeout (time after connection for full response)
        if (timeoutOpts.response) {
          req.on('response', (res: http.IncomingMessage) => {
            const responseTimer = setTimeout(() => {
              req.destroy();
              const err = new TimeoutError('Response timeout');
              (err as any).code = 'ETIMEDOUT';
              reject(err);
            }, timeoutOpts.response);
            res.on('end', () => clearTimeout(responseTimer));
            res.on('close', () => clearTimeout(responseTimer));
          });
        }
      } else if (config.timeout) {
        req.setTimeout(config.timeout, () => {
          req.destroy();
          reject(new TimeoutError());
        });
      }

      req.on('error', (err: Error) => {
        // Cleanup abort handler
        if (this._signal) {
          this._signal.removeEventListener('abort', abortHandler);
        }
        reject(err);
      });

      // Write body or pipe formData
      if (config.formData) {
        config.formData.pipe(req);
      } else {
        if (config.body) {
          req.write(config.body);
        }
        req.end();
      }
    });
  }

  // Make RequestWrapper thenable (await nklient.get(url) auto-executes)
  then<TResult1 = NklientResponse, TResult2 = never>(
    onfulfilled?: ((value: NklientResponse) => TResult1 | PromiseLike<TResult1>) | undefined | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | undefined | null
  ): Promise<TResult1 | TResult2> {
    return this.exec().then(onfulfilled, onrejected);
  }

  catch<TResult = never>(
    onrejected?: ((reason: any) => TResult | PromiseLike<TResult>) | undefined | null
  ): Promise<NklientResponse | TResult> {
    return this.exec().catch(onrejected);
  }
}

// Cookie helper functions
function setCookieHelper(cookie: string, url: string, jar: CookieJar | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!jar) {
      reject(new Error('No cookie jar available'));
      return;
    }
    jar.setCookie(cookie, url, (err: Error | null) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function getCookiesHelper(url: string, jar: CookieJar | null): Promise<any[]> {
  return new Promise((resolve, reject) => {
    if (!jar) {
      resolve([]);
      return;
    }
    jar.getCookies(url, (err: Error | null, cookies: any[]) => {
      if (err) reject(err);
      else resolve(cookies || []);
    });
  });
}

function clearCookiesHelper(jar: CookieJar | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!jar) {
      resolve();
      return;
    }
    if (typeof jar.removeAllCookies === 'function') {
      jar.removeAllCookies((err: Error | null) => {
        if (err) reject(err);
        else resolve();
      });
    } else {
      resolve();
    }
  });
}

// Main nklient object
const nklient = {
  // Direct HTTP methods (use global interceptors)
  get(uri?: string) {
    return new RequestWrapper('GET', uri);
  },

  post(uri?: string) {
    return new RequestWrapper('POST', uri);
  },

  put(uri?: string) {
    return new RequestWrapper('PUT', uri);
  },

  patch(uri?: string) {
    return new RequestWrapper('PATCH', uri);
  },

  delete(uri?: string) {
    return new RequestWrapper('DELETE', uri);
  },

  head(uri?: string) {
    return new RequestWrapper('HEAD', uri);
  },

  options(uri?: string) {
    return new RequestWrapper('OPTIONS', uri);
  },

  request(options: any): RequestWrapper {
    const uri = typeof options === 'string' ? options : (options && (options.uri || options.url));
    const method = typeof options === 'string' ? 'GET' : (options && (options.method || 'GET'));
    return new RequestWrapper(method, uri || undefined);
  },

  // Create client with configuration (alias: create)
  create(config?: any) {
    return this.createClient(config);
  },

  createClient(config?: string | Record<string, any>) {
    const configLoader = new ConfigLoader();
    let clientConfig: ClientConfig;

    if (typeof config === 'string') {
      try {
        clientConfig = configLoader.loadFromFile(config);
      } catch (err: any) {
        throw new Error(`Failed to create client: ${err.message}`);
      }
    } else if (config && typeof config === 'object') {
      try {
        clientConfig = configLoader.loadConfig(config);
      } catch (err: any) {
        throw new Error(`Failed to create client: ${err.message}`);
      }
    } else {
      clientConfig = configLoader.getDefaultConfig();
    }

    // Create cookie jar if cookies are enabled
    const jar = clientConfig.cookies ? new CookieJar() : null;

    // Per-instance interceptor arrays (fixes global state leak)
    const clientInterceptors: InterceptorArrays = {
      request: [],
      response: []
    };

    const client = {
      config: clientConfig,
      jar,

      get(uri: string) {
        return new RequestWrapper('GET', uri, clientConfig, jar, clientInterceptors);
      },

      post(uri: string) {
        return new RequestWrapper('POST', uri, clientConfig, jar, clientInterceptors);
      },

      put(uri: string) {
        return new RequestWrapper('PUT', uri, clientConfig, jar, clientInterceptors);
      },

      patch(uri: string) {
        return new RequestWrapper('PATCH', uri, clientConfig, jar, clientInterceptors);
      },

      delete(uri: string) {
        return new RequestWrapper('DELETE', uri, clientConfig, jar, clientInterceptors);
      },

      head(uri: string) {
        return new RequestWrapper('HEAD', uri, clientConfig, jar, clientInterceptors);
      },

      options(uri: string) {
        return new RequestWrapper('OPTIONS', uri, clientConfig, jar, clientInterceptors);
      },

      request(options: any) {
        const uri = typeof options === 'string' ? options : (options.uri || options.url);
        const method = typeof options === 'string' ? 'GET' : (options.method || 'GET');
        const wrapper = new RequestWrapper(method, uri, clientConfig, jar, clientInterceptors);

        if (typeof options === 'object') {
          if (options.headers) wrapper.headers(options.headers);
          if (options.body) wrapper.body(options.body);
          if (options.json) wrapper.json(options.json);
          if (options.form) wrapper.form(options.form);
          if (options.timeout !== undefined) wrapper.timeout(options.timeout);
          if (options.maxRedirects !== undefined) wrapper.maxRedirects(options.maxRedirects);
          if (options.allowHttpsToHttp !== undefined) wrapper.allowHttpsToHttp(options.allowHttpsToHttp);
          if (options.blockPrivateNetworks !== undefined) wrapper.blockPrivateNetworks(options.blockPrivateNetworks);
          if (options.allowedDomains !== undefined) wrapper.allowedDomains(options.allowedDomains);
          if (options.blockedDomains !== undefined) wrapper.blockedDomains(options.blockedDomains);
        }

        return wrapper;
      },

      // Client-specific interceptors (isolated from global)
      interceptors: createInterceptorManager(clientInterceptors),

      compactInterceptors() {
        clientInterceptors.request = clientInterceptors.request.filter(i => i !== null);
        clientInterceptors.response = clientInterceptors.response.filter(i => i !== null);
      },

      getInterceptorArrayLength(type: 'request' | 'response') {
        return clientInterceptors[type] ? clientInterceptors[type].length : 0;
      },

      clearProxyAgents() {
        proxyAgents.clear();
      },

      getProxyAgentCacheSize() {
        return proxyAgents.size;
      }
    };

    return client;
  },

  // Cookie methods
  setCookie: setCookieHelper,
  getCookies: getCookiesHelper,

  clearCookies(jar?: CookieJar | null) {
    if (jar === null) {
      // Explicitly passed null: do nothing
      return Promise.resolve();
    }
    return clearCookiesHelper(jar || globalCookieJar);
  },

  jar(): CookieJar {
    return new CookieJar();
  },

  // Agent management
  closeAgents() {
    Object.values(agents).forEach(agent => {
      if (agent && typeof agent.destroy === 'function') {
        agent.destroy();
      }
    });
  },

  // Cleanup method
  cleanup() {
    this.clearProxyAgents();
    this.closeAgents();
    urlCache.clear();
    clearCookiesHelper(globalCookieJar).catch(() => {});
  },

  // Global interceptor management
  interceptors: createInterceptorManager(globalInterceptors),

  compactInterceptors() {
    globalInterceptors.request = globalInterceptors.request.filter(i => i !== null);
    globalInterceptors.response = globalInterceptors.response.filter(i => i !== null);
  },

  getInterceptorArrayLength(type: 'request' | 'response') {
    return globalInterceptors[type] ? globalInterceptors[type].length : 0;
  },

  clearProxyAgents() {
    proxyAgents.clear();
  },

  getProxyAgentCacheSize() {
    return proxyAgents.size;
  }
};

export = nklient;
