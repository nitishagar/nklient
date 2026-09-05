---
sidebar_position: 6
---

# Configuration

## Instances with defaults

There is no global `defaults()` API — use per-instance config:

```javascript
const api = nklient.create({
  baseUrl: 'https://api.example.com',
  defaultHeaders: { Authorization: 'Bearer token' },
  timeout: 10000,
  retry: { attempts: 5, delay: 1000 }
});
await api.get('/users').exec();
```

`create()` is an alias of `createClient()`. Instances get an isolated
cookie jar (when `cookies: true`) and isolated interceptor arrays.

## Config files

```javascript
const api = nklient.createClient('./client-config.json');
```

Missing files throw `Configuration file not found: …`; bad JSON throws
`Invalid JSON in configuration file: …`; schema violations throw
`Failed to create client: Invalid configuration: …`. The schema lives
inline in `src/config/ConfigLoader.ts`.

## Full option reference

| Key | Type | Default | Notes |
|---|---|---|---|
| `baseUrl` | absolute URI string | `''` | Prepended to relative request URLs, joined with exactly one slash |
| `defaultHeaders` | string map | `{}` | Values coerced to strings |
| `timeout` | integer ms ≥ 0 | `30000` | `0` disables |
| `maxRedirects` | integer ≥ 0 | `5` | `0` disables following |
| `retry.attempts` | integer ≥ 0 | `1` | `0`/`1` = single attempt |
| `retry.delay` | integer ms ≥ 0 | `1000` | `0` = immediate |
| `retry.maxDelay` | integer ms ≥ 0 | `30000` | Backoff cap |
| `retry.retryOnStatusCodes` | int 100–599 array | `[408, 429, 500, 502, 503, 504]` | |
| `retry.backoffMultiplier` | number ≥ 1 | `2` | Floats allowed |
| `keepAlive` | boolean | `true` | Config-only |
| `cookies` | boolean | `false` | Config-only; enables the shared jar |
| `followRedirects` | boolean | `true` | Config-only |
| `decompress` | boolean | `true` | Config-only |
| `allowHttpsToHttp` | boolean | `false` | See [guards](./guards) |
| `blockPrivateNetworks` | boolean | `true` | See [guards](./guards) |
| `allowedDomains` | string array | `[]` | Empty = no filtering |
| `blockedDomains` | string array | `[]` | Empty = no filtering, wins over allowlist |

`baseUrl`, `defaultHeaders`, `keepAlive`, `cookies`, `followRedirects`
and `decompress` have **no fluent setter** — they are config-only.
`rejectUnauthorized` is not a config key at all (unknown keys are rejected).

## Validation rules

- Unknown top-level or `retry.*` keys are rejected.
- Non-finite numbers (`NaN`/`Infinity`) are rejected up front (they would
  otherwise coerce to `0` silently).
- Digit strings coerce for numeric fields (`"5000"` → `5000`);
  booleans coerce 1/0 and `null` coerces to `0` for integers;
  `"true"`/`1` → `true` and `"false"`/`0` → `false` for booleans.
- Merging is shallow with one-level object spread: partial `retry`
  objects keep the remaining defaults.
