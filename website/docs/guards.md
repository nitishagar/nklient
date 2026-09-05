---
sidebar_position: 4
---

# Redirect-security guards

Guards apply to **redirect targets only** — never to the initial request
URL. They are evaluated in this order: redirect limit → loop → protocol
downgrade → private network → domain blocklist → domain allowlist.

## Options (secure defaults)

| Setter / config key | Default | Meaning |
|---|---|---|
| `allowHttpsToHttp(bool)` | `false` | Block `https:` → `http:` downgrades |
| `blockPrivateNetworks(bool)` | `true` | Block cross-host pivots into private address space |
| `allowedDomains([...])` | `[]` (no filtering) | Subdomain-aware allowlist |
| `blockedDomains([...])` | `[]` (no filtering) | Subdomain-aware blocklist (wins over allowlist) |

```javascript
// Opt in to a downgrade for one request
await nklient.get('https://a.example').allowHttpsToHttp(true).exec();

// Opt out of the private-network guard (e.g. local dev)
await nklient.get(url).blockPrivateNetworks(false).exec();

// Domain filtering
await nklient.get(url).allowedDomains(['example.com', 'trusted.com']).exec();
await nklient.get(url).blockedDomains(['evil.com']).exec();
```

Matching is exact-or-subdomain (`sub.trusted.com` matches `trusted.com`;
`eviltrusted.com` does not) and case-insensitive.

## Method rewriting

Redirects follow the curl/browser convention: `303` always becomes `GET`
(except `HEAD`), and `POST` becomes `GET` on `301`/`302`. Rewritten hops
drop the body and its framing headers. `307`/`308` preserve method and
body.

## Credential stripping

`Authorization`, `Proxy-Authorization` and explicit `Cookie` headers are
stripped when a redirect crosses an origin boundary (scheme, hostname or
effective port — browser-origin semantics, default ports normalized).
Same-origin hops keep them. Jar-managed cookies were already scoped
per-URL and are unaffected.

## Violations

| Error | Code |
|---|---|
| `ProtocolDowngradeError` | `PROTOCOL_DOWNGRADE` |
| `PrivateNetworkError` | `PRIVATE_NETWORK` |
| `RedirectLoopError` | `REDIRECT_LOOP` |
| `UnauthorizedDomainError` | `UNAUTHORIZED_DOMAIN` |
| `BlockedDomainError` | `BLOCKED_DOMAIN` |

Each carries the offending `redirectUrl`. Redirect cycles fail fast with
`RedirectLoopError` (the visited set is seeded with the initial URL and is
per-chain, so retries start fresh); over-long linear chains still fail with
`MaxRedirectsError`.

The private-network guard covers `localhost`/`*.localhost`, RFC 1918,
loopback, link-local, unspecified and IPv4-mapped IPv6 literals — checked
as hostname literals with no DNS lookups, by design. Same-hostname hops
(relative redirects) are exempt. Hex/octal/single-int IP evasions and
same-host port pivots are documented non-goals.

## TLS posture

HTTPS uses TLS ≥ 1.2 by default (global agent and per request).
`rejectUnauthorized(false)` only warns (plus an error log when
`NODE_ENV=production`) and never throws; it is meaningless for plain HTTP.
