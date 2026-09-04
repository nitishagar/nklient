---
sidebar_position: 7
---

# Interceptors

Request interceptors run in registration order before transport; response
interceptors run only on non-retryable or final responses. Ejected slots
are skipped without renumbering live ids.

```javascript
// Request interceptor
const reqId = nklient.interceptors.request.use(async (config) => {
  config.headers['X-Request-ID'] = generateId();
  return config;
});

// Response interceptor
const resId = nklient.interceptors.response.use(async (response) => {
  console.log(`Response: ${response.statusCode}`);
  return response;
});

// Remove
nklient.interceptors.request.eject(reqId);
nklient.interceptors.response.eject(resId);
```

## Global vs instance isolation

- `nklient.interceptors` is **global**: shared by every direct
  `nklient.get/post/…` call. Never store per-request state there.
- `client.interceptors` (from `create()`/`createClient()`) is **isolated**
  per client: middleware registered on one client never affects another
  client or the global chain.

Use `nklient.compactInterceptors()` (or `client.compactInterceptors()`)
to squeeze out ejected slots, and `getInterceptorArrayLength('request' |
'response')` to inspect chain size in tests.
