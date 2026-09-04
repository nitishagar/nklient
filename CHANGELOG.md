# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

### Changed
- Throw typed `MaxRedirectsError` (`ERR_MAX_REDIRECTS`) and
  `ResponseTooLargeError` (`ERR_RESPONSE_TOO_LARGE`) instead of generic
  `Error` (S1).
- Negative `timeout` / `maxRedirects` / `maxResponseSize` / `retry.attempts` /
  `retry.delay` throw `RangeError`; zero semantics pinned per field (S2).
- README Development Status documents S1–S3 semantics and final counts (S4).
- Full suite: 192 passing / 0 pending / 0 failing; coverage gates hold.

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