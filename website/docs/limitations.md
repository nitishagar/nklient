---
sidebar_position: 9
---

# Known limitations & roadmap

Everything nklient does not do, in one place — so absence of a feature
never reads as an undocumented surprise. Items are grouped by whether
they are deliberate non-goals, future work, or owner-side actions.

## Deliberate non-goals

These were considered against axios/gotparity work and explicitly
rejected; they will not be added without a new plan amendment:

- **HTTP/2 transport** — HTTP/1.1 via `http`/`https` only; no `http2`
  module usage. (The `HTTP/2 Support` test block name was a mislabel for
  HTTPS-via-nock and has been renamed.)
- **Retry method gating** — retries apply to every method, including
  non-idempotent ones. There is no idempotency scoping.
- **DNS-resolution guards** — redirect guards check hostname literals
  only, with no DNS lookups, by design (mocked transports resolve
  through the real resolver otherwise).
- **Hex/octal/single-int IP evasions** — treated as public hostnames.
- **Same-host port pivots** — the private-network guard targets
  cross-host pivots; a same-host redirect to a private port is not
  blocked, and credential stripping is origin-aware (scheme/host/port).
- **Browser-only surface** — no `withCredentials`/XSRF handling, no
  browser build, no `nklient.defaults()` API.

## Evaluated but not adopted (axios/got comparison)

- **Upload progress** — download progress only. Without totals for
  streams the signal is weak; buffered uploads complete in one write.
- **Pagination helpers** (`paginate.each/all`) — a new subsystem per
  API shape; no generic form fits all endpoints.
- **RFC 7234 response cache** — same reasoning; per-API invalidation
  semantics differ too much to generalize safely.
- **Hook/event layers and transform arrays** — request/response
  interceptors already cover middleware; a second layer would duplicate.
- **`beforeRedirect` hook and `paramsSerializer`** — no observed demand;
  guards plus `addQueryToUrl` cover the tested surface.
- **DNS cache / lookup options, `socketPath`, advanced TLS knobs**
  beyond the TLS 1.2 floor — transport tuning with no workload asking
  for it (the workload envelope is empty: no RPS/latency SLOs anywhere).

## Known edges and operational notes

- **In-memory state only** — cookie jars, proxy-agent cache (max 100,
  5-minute TTL) and URL cache (max 500, 10-minute TTL) do not persist.
- **Concurrent shared state** — global agents, caches and global
  interceptors are shared across concurrent requests; per-request state
  must never live in interceptor arrays.
- **Multipart redirect re-send** — a 307/308 redirect replays buffered
  bodies; consumed multipart streams cannot rewind and will fail loudly
  rather than silently.
- **Lint is clean; `prettier --check` is not** — formatting debt across
  ~30 files predates this work; CI does not run it.
- **One timing-sensitive test** — `retry should cap delay at maxDelay`
  flaked once under coverage instrumentation; raising its bound would
  erase cap-vs-uncapped discrimination, so it stands as-is.
- **Dependabot advisories** on the default branch are owner triage
  (no dependency changes are planned beyond removals already done).

## Pending owner actions

- **Publish rights** — registry tokens so far cannot publish; the 2.0.0
  release went up owner-side. Future releases need a working publish
  credential (classic Publish token, granular token covering `nklient`,
  interactive login, or trusted publishing from CI).
- **Docs deploy** — `.github/workflows/docs.yml` is complete but
  unpushed (OAuth credential lacks `workflow` scope); GitHub Pages was
  never enabled (needs Settings → Pages → Source: GitHub Actions once).
  Until then the site builds locally via `npm run build` in `website/`.
