---
sidebar_position: 1
---

# Introduction

**nklient** is a modern HTTP client for Node.js: promise-based fluent API, HTTPS with secure defaults, cookie jars, abort-aware retries, streaming, proxies, compression, redirect following, and secure-by-default redirect guards — in **3 runtime dependencies** (`http-proxy-agent`, `https-proxy-agent`, `tough-cookie`; config validation, LRU caches and multipart encoding are zero-dependency internals).

Requires **Node.js ≥ 18**.

## Installation

```bash
npm install nklient
```

## Quick start

```javascript
const nklient = require('nklient');

// Simple GET
const response = await nklient.get('https://api.example.com/users').exec();
console.log(response.body);

// POST with JSON (Content-Type set automatically)
const created = await nklient.post('https://api.example.com/users')
  .json({ name: 'Ada' })
  .exec();

// Errors carry stable codes — assert those, not message text
try {
  await nklient.get('https://flaky.example.com/data').timeout(5000).exec();
} catch (error) {
  if (error.code === 'ETIMEDOUT') {
    console.error('timed out, retry later');
  }
}
```

Every request is built by chaining setters and finished with `.exec()`
(the wrapper is also thenable, so `await nklient.get(url)` works without
`.exec()`).

## Response shape

Every non-stream response resolves to:

| Field | Type | Notes |
|---|---|---|
| `statusCode` | `number` | HTTP status |
| `headers` | `object` | Lowercased response headers |
| `body` | `any` | Parsed JSON for JSON content, string otherwise, `Buffer` when `encoding(null)` |
| `data` | `any` | Alias of `body` (same reference) |

There are no other response fields — no `request`, no `duration`.

## Performance

Localhost JSON benchmark (500 sequential + 20×25 concurrent, keep-alive
everywhere it is on by default), three runs on one box:

| Client | Sequential rps | Concurrent rps |
|---|---|---|
| nklient | ~830–1740 | ~580–2220 |
| got 16 | ~420–690 | ~510–770 |
| axios 1.x (default agent) | ~230–390 | ~410–870 |
| undici `fetch` | ~200–300 | ~470–1070 |

The edge is sequential latency (p50 ~0.5 ms vs 1.1–3.5 ms): a lean
per-request path with no transform pipeline and a cached URL parser. Two
honest caveats: the box is noisy (wide ranges), and axios's default agent
has keep-alive off while nklient's is on — part of the out-of-box posture,
not just stack speed. Concurrent throughput is roughly at parity.

## What's next

- [Making requests](./requests) — methods, headers, bodies, query strings, timeouts
- [Advanced features](./advanced) — cookies, retry, streaming, proxy, abort, multipart, auth
- [Redirect-security guards](./guards) — downgrade/private-network/loop/domain controls
- [Error catalog](./errors) — all 11 error classes and the boundary table
- [Configuration](./configuration) — instances, config files, validation rules
- [Interceptors](./interceptors) — request/response middleware
- [Examples](./examples) — runnable scripts
- [Known limitations & roadmap](./limitations) — what nklient deliberately does not do
