---
sidebar_position: 2
---

# Making requests

## HTTP methods

Each returns a chainable request wrapper:

```javascript
nklient.get(url)
nklient.post(url)
nklient.put(url)
nklient.patch(url)
nklient.delete(url)
nklient.head(url)
nklient.options(url)
// Generic form:
nklient.request({ method: 'GET', uri: url })
```

## Headers

```javascript
// Single header
nklient.get(url).headers('Authorization', 'Bearer token');
// Object form
nklient.get(url).headers({ Authorization: 'Bearer token', 'X-Custom': 'v' });
```

## Bodies

```javascript
nklient.post(url).json({ key: 'value' });          // JSON + Content-Type
nklient.post(url).form({ user: 'ada', pw: 'x' });  // urlencoded form
nklient.post(url).body('raw string');              // raw string
nklient.post(url).body(Buffer.from([0x01]));       // raw buffer
```

Buffered string/`Buffer` bodies are sent with `Content-Length` (a
user-supplied `Content-Length`, in any casing, always wins). See
[multipart uploads](./advanced#multipart-uploads) for files.

## Query parameters

```javascript
nklient.get(url).query({ page: 1, limit: 10 });
// → url?page=1&limit=10 (merged with any existing query)
```

Empty objects leave the URL unchanged; `undefined`/`null` values are omitted.

## Timeouts

```javascript
nklient.get(url).timeout(5000); // single overall timeout (0 = disabled)
nklient.get(url).timeout({ connect: 2000, response: 8000, overall: 15000 });
```

Timeout rejection is a typed `TimeoutError` (`code: 'ETIMEDOUT'`).
Negative or non-finite values throw `RangeError` synchronously.

## Response encoding

```javascript
nklient.get(url).encoding('utf8'); // default: decode text, parse JSON bodies
nklient.get(url).encoding(null);   // raw Buffer body
```

JSON parsing applies to `application/json` content (charset suffixes
included); unparsable JSON stays a string.
