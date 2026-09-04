---
sidebar_position: 8
---

# Examples

Runnable scripts live in [`examples/`](https://github.com/nitishagar/nklient/tree/master/examples)
(`node examples/<name>.js` after `npm install`):

| Script | Demonstrates |
|---|---|
| `basic-usage.js` | GET/POST with a `baseUrl` client, headers, timeout |
| `config-file.js` | Loading client config from a JSON file, per-request overrides |
| `advanced-features.js` | Cookies, retry, interceptors, streaming |
| `guards-and-boundaries.js` | Fully offline: private-network blocking, domain blocklist, size limits, `RangeError` boundaries, the `data` alias |

The guards example runs a local server and prints one line per guard:

```
private pivot -> PRIVATE_NETWORK
blocklist -> BLOCKED_DOMAIN
oversize -> ERR_RESPONSE_TOO_LARGE
negative timeout -> RangeError
plain GET -> 200 {"ok":true}
```

The test suite additionally contains 15 mock-free end-to-end tests
(`tests/e2e.test.js`) against local HTTP/HTTPS servers covering CRUD,
cookies, flaky retry, redirect chains, compression, multipart uploads,
timeouts, aborts, streaming, a forward proxy and live TLS.
