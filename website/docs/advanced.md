---
sidebar_position: 3
---

# Advanced features

## Cookies

Cookie jars are opt-in per request; failures to send or store cookies never
fail the request.

```javascript
const jar = nklient.jar();
await nklient.post('https://api.example.com/login').jar(jar).json(creds).exec();
const profile = await nklient.get('https://api.example.com/profile').jar(jar).exec();

// Explicitly skip cookies for one request
await nklient.get(url).noJar().exec();
```

Clients created with `{ cookies: true }` share one jar across their requests.

## Retry with abort-aware backoff

```javascript
await nklient.get('https://flaky.example.com/data')
  .retry({
    attempts: 3,          // total attempts; 0/1 = single attempt
    delay: 1000,          // base delay ms; 0 = immediate
    maxDelay: 10000,      // spacing cap
    backoffMultiplier: 2, // spacing = min(delay * mult^(n-1), maxDelay)
    retryOnStatusCodes: [408, 429, 500, 502, 503, 504]
  })
  .exec();
```

When attempts are exhausted the error is `RetryExhaustedError`
(`ERR_RETRY_EXHAUSTED`); single-attempt failures surface the underlying
error. Aborting during a backoff sleep rejects `AbortError` immediately —
no further attempt fires.

## Redirect following

301/302/303/307/308 responses with a `Location` header are followed
automatically (up to `maxRedirects`, default 5; `0` disables following).
A missing `Location` resolves as a normal response. See
[guards](./guards) for downgrade, private-network, loop and domain controls.

## Compression

`gzip`, `deflate` and `br` responses are decompressed automatically
(`decompress` is `true` by default and can only be set via client config).
Decompression stream errors reject the request.

## Streaming and progress

```javascript
// Response as a stream (always a proper Readable)
const res = await nklient.get('https://example.com/big.zip').stream().exec();
res.body.pipe(fs.createWriteStream('big.zip'));

// Progress callback (buffered mode)
await nklient.get(url).onDownloadProgress(({ loaded, total }) => {
  console.log(`downloaded ${loaded} of ${total ?? 'unknown'}`);
}).exec();
```

`loaded` is monotonically non-decreasing; the terminal emission equals the
total bytes. `total` comes from `Content-Length` when the server sends one.

## Response size limits

```javascript
await nklient.get(url).maxResponseSize(1024 * 1024).exec(); // 0 = no limit
```

Breaches destroy the stream mid-body and reject `ResponseTooLargeError`
(`ERR_RESPONSE_TOO_LARGE`).

## Proxy and custom agents

```javascript
await nklient.get(url).proxy('http://proxy.company.com:8080').exec();
await nklient.get(url).agent(customHttpAgent).exec();
```

Proxy agents are cached per proxy+protocol (LRU, max 100, 5-minute TTL);
inspect with `nklient.getProxyAgentCacheSize()` and drop with
`nklient.clearProxyAgents()`. Global keep-alive agents (50 sockets) are
torn down with `nklient.closeAgents()`, or everything at once with
`nklient.cleanup()`.

## Cancellation

```javascript
const controller = new AbortController();
const pending = nklient.get(url).signal(controller.signal).exec();
controller.abort(); // rejects AbortError (ERR_ABORTED)
```

A pre-aborted signal rejects without any network activity; in-flight abort
destroys the request.

## Multipart uploads

```javascript
await nklient.post('https://api.example.com/upload')
  .multipart({ title: 'q3' })
  .attach('file', Buffer.from('a1,b2,c3'), 'report.csv')
  .attach('photo', fs.createReadStream('a.png'), 'a.png')
  .exec();
```

Fields go first, then attachments, as `multipart/form-data` (chunked).
Filenames are sanitized against header injection.

## Auth helpers

```javascript
nklient.get(url).auth('user', 'pass');   // Basic
nklient.get(url).bearerToken('token');   // Bearer
```

## Per-request cookies and TLS flags

```javascript
nklient.get(url).cookies({ session: 'abc' }); // throws without a URI; rejects CRLF
nklient.get('https://self-signed.local').rejectUnauthorized(false); // warns, never throws
```
