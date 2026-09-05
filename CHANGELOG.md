# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Opt-in `validateStatus(fn)` status gate (default: resolve every status);
  rejections are `HttpStatusError` (`ERR_HTTP_STATUS`, never retried).
- `ok` flag on all responses (`true` for 2xx).
- Curl/browser redirect method rewriting: 303 → GET (except HEAD),
  POST → GET on 301/302; 307/308 preserved.
- `baseUrl` joins with exactly one slash.

### Fixed
- `Authorization` / `Proxy-Authorization` / explicit `Cookie` headers no
  longer forward across origin boundaries (scheme/host/port) on redirect.

## [2.0.0] - 2026-09-04

### Added
- Redirect-security guards (S3, secure by default, redirect targets only):
  `allowHttpsToHttp` (default false), `blockPrivateNetworks` (default true),
  `allowedDomains` / `blockedDomains` (default [] = no filtering, blocklist wins,
  subdomain-aware), redirect-loop detection; 5 typed errors
  (`ProtocolDowngradeError`/`PROTOCOL_DOWNGRADE`, `PrivateNetworkError`/
  `PRIVATE_NETWORK`, `RedirectLoopError`/`REDIRECT_LOOP`,
  `UnauthorizedDomainError`/`UNAUTHORIZED_DOMAIN`, `BlockedDomainError`/
  `BLOCKED_DOMAIN`); TLS 1.2 minimum on HTTPS; `response.data` alias of `body`.
- Abort-during-backoff (S2): abort mid-backoff rejects `AbortError` promptly.
- Stream mid-body abort test (S4, live server): aborting a `.stream()`
  response destroys the stream promptly with no hang.
- Download-progress determinism tests (R4, live server): monotonic
  `loaded`, exact terminal emission, content-length totals.
- Offline guards-and-boundaries example (`examples/guards-and-boundaries.js`).
- Zero-dependency core (R5): hand config validator, hand TTL-LRU, hand
  multipart encoder with ordering/filename/backpressure tests.
- End-to-end suite (R7, 15 tests, zero mocks): live CRUD, cookies, retry,
  redirects, compression, multipart, interceptors, timeouts, abort,
  streaming, forward proxy, TLS, guards and limits.

### Changed
- Throw typed `MaxRedirectsError` (`ERR_MAX_REDIRECTS`) and
  `ResponseTooLargeError` (`ERR_RESPONSE_TOO_LARGE`) instead of generic
  `Error` (S1).
- Negative and non-finite (`NaN`/`Infinity`) `timeout` / `maxRedirects` /
  `maxResponseSize` / `retry.attempts` / `retry.delay` throw `RangeError`;
  zero semantics pinned per field (S2, R3). `createClient` rejects
  non-finite numbers as `Invalid configuration` (R3).
- Buffered string/Buffer bodies are sent with `Content-Length` (R7):
  chunked GET/DELETE bodies are rejected 400 by strict servers.
- Runtime dependencies cut from 7 to 3 (`http-proxy-agent`,
  `https-proxy-agent`, `tough-cookie` retained as audited
  protocol-correctness code); `eslint` clean; README stale references
  corrected (R2, R5).
- README Development Status documents S1–S3 semantics and final counts (S4).
- Full suite: 224 passing / 0 pending / 0 failing (15 live e2e, no mocks);
  coverage gates hold.

### Removed
- `npm run benchmark` phantom script (`scripts/benchmarks.js` absent) (S0).

### Security
- Tracked `scripts/enforce-no-coauthor.sh` attribution guard wired into
  `check:attribution` / `pretest` (S0).

## [1.0.0] - 2025-09-06

### Changed
- Updated version to 1.0.0

## [1.0.0] - 2025-09-05

### Added
- Initial release with full HTTP/S client functionality
- Fluent API with method chaining
- Cookie management with tough-cookie
- Retry logic with exponential backoff
- Request/response interceptors
- Streaming support with progress tracking
- Proxy support
- Automatic compression handling
- TypeScript definitions