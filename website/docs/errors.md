---
sidebar_position: 5
---

# Error catalog

All errors extend `NklientError` (`name` + stable `code`). Assert `code`.

| Class | Code | When |
|---|---|---|
| `TimeoutError` | `ETIMEDOUT` | Timeout fires (scalar or granular) |
| `RetryExhaustedError` | `ERR_RETRY_EXHAUSTED` | Attempts ran out (carries `attempts`, `lastError`); only when attempts > 1 |
| `AbortError` | `ERR_ABORTED` | Signal aborted (pre-flight, in-flight, mid-backoff) |
| `MaxRedirectsError` | `ERR_MAX_REDIRECTS` | Redirect limit breached (carries `redirectCount`) |
| `ResponseTooLargeError` | `ERR_RESPONSE_TOO_LARGE` | `maxResponseSize` breached mid-body (carries `maxSize`) |
| `ProtocolDowngradeError` | `PROTOCOL_DOWNGRADE` | `https:` → `http:` redirect blocked |
| `PrivateNetworkError` | `PRIVATE_NETWORK` | Cross-host redirect into private space blocked |
| `RedirectLoopError` | `REDIRECT_LOOP` | Redirect cycle detected |
| `UnauthorizedDomainError` | `UNAUTHORIZED_DOMAIN` | Redirect target outside `allowedDomains` |
| `BlockedDomainError` | `BLOCKED_DOMAIN` | Redirect target in `blockedDomains` |
| `HttpStatusError` | `ERR_HTTP_STATUS` | `validateStatus` rejected (carries `statusCode` + `response`; never retried) |

Guard errors also carry `redirectUrl`. Synchronous misuse throws builtin
errors: missing URI (`Error: URI is required`), `cookies()` without a URI
or with CRLF (`Error`), non-array domain lists and non-function
`validateStatus` (`TypeError`), and numeric boundaries below (`RangeError`).

## Status validation

By default every status resolves (with an `ok` flag: `true` for 2xx).
Opt in to axios-style rejection:

```javascript
await nklient.get(url)
  .validateStatus(status => status < 400)
  .exec(); // 404 → HttpStatusError (ERR_HTTP_STATUS)
```

Validation runs after response interceptors on the final response and is
never retried nor wrapped in `RetryExhaustedError`.

## Boundary inputs

Negative **and** non-finite (`NaN`/`Infinity`) numerics throw `RangeError`
at the setter seam; other types are untouched. Zero is pinned per field:

| Input | `0` | Negative / `NaN` / `±Infinity` |
|---|---|---|
| `timeout` (scalar or object value) | Disabled | Throw `RangeError` |
| `maxRedirects` | No follows (first redirect rejects) | Throw `RangeError` |
| `maxResponseSize` | No limit (same as unset) | Throw `RangeError` |
| `retry.attempts` | `0`/`1` = single attempt | Throw `RangeError` |
| `retry.delay` | Immediate retry | Throw `RangeError` |

The same rules apply to `createClient` config objects, which additionally
reject unknown keys, malformed URLs, out-of-range status codes and
sub-minimum multipliers as `Invalid configuration` (see
[configuration](./configuration)).
