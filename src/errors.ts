export class NklientError extends Error {
  code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = 'NklientError';
    this.code = code;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class TimeoutError extends NklientError {
  constructor(message = 'Request timeout') {
    super(message, 'ETIMEDOUT');
    this.name = 'TimeoutError';
  }
}

export class RetryExhaustedError extends NklientError {
  attempts: number;
  lastError: Error;

  constructor(attempts: number, lastError: Error) {
    super(
      `Request failed after ${attempts} attempt(s): ${lastError.message}`,
      'ERR_RETRY_EXHAUSTED'
    );
    this.name = 'RetryExhaustedError';
    this.attempts = attempts;
    this.lastError = lastError;
  }
}

export class MaxRedirectsError extends NklientError {
  redirectCount: number;

  constructor(redirectCount: number) {
    super(`Maximum redirects exceeded (${redirectCount})`, 'ERR_MAX_REDIRECTS');
    this.name = 'MaxRedirectsError';
    this.redirectCount = redirectCount;
  }
}

export class ResponseTooLargeError extends NklientError {
  maxSize: number;

  constructor(maxSize: number) {
    super(`Response body too large (limit: ${maxSize} bytes)`, 'ERR_RESPONSE_TOO_LARGE');
    this.name = 'ResponseTooLargeError';
    this.maxSize = maxSize;
  }
}

export class AbortError extends NklientError {
  constructor(message = 'The operation was aborted') {
    super(message, 'ERR_ABORTED');
    this.name = 'AbortError';
  }
}

// Rejected only via the opt-in validateStatus gate (never retried, never
// wrapped in RetryExhaustedError). Carries the failing status and, for
// buffered responses, the full response for inspection.
export class HttpStatusError extends NklientError {
  statusCode: number;
  response?: any;

  constructor(statusCode: number, response?: any) {
    super(`Request failed with status code ${statusCode}`, 'ERR_HTTP_STATUS');
    this.name = 'HttpStatusError';
    this.statusCode = statusCode;
    this.response = response;
  }
}

// --- Redirect-security errors (S3). Existing classes above are untouched. ---

export class ProtocolDowngradeError extends NklientError {
  redirectUrl?: string;

  constructor(redirectUrl?: string) {
    super(
      redirectUrl
        ? `HTTPS to HTTP redirect blocked: ${redirectUrl}`
        : 'HTTPS to HTTP redirect blocked',
      'PROTOCOL_DOWNGRADE'
    );
    this.name = 'ProtocolDowngradeError';
    this.redirectUrl = redirectUrl;
  }
}

export class PrivateNetworkError extends NklientError {
  redirectUrl?: string;

  constructor(redirectUrl?: string) {
    super(
      redirectUrl
        ? `Redirect to private network blocked: ${redirectUrl}`
        : 'Redirect to private network blocked',
      'PRIVATE_NETWORK'
    );
    this.name = 'PrivateNetworkError';
    this.redirectUrl = redirectUrl;
  }
}

export class RedirectLoopError extends NklientError {
  redirectUrl?: string;

  constructor(redirectUrl?: string) {
    super(
      redirectUrl
        ? `Redirect loop detected: ${redirectUrl}`
        : 'Redirect loop detected',
      'REDIRECT_LOOP'
    );
    this.name = 'RedirectLoopError';
    this.redirectUrl = redirectUrl;
  }
}

export class UnauthorizedDomainError extends NklientError {
  redirectUrl?: string;

  constructor(redirectUrl?: string) {
    super(
      redirectUrl
        ? `Redirect to unauthorized domain blocked: ${redirectUrl}`
        : 'Redirect to unauthorized domain blocked',
      'UNAUTHORIZED_DOMAIN'
    );
    this.name = 'UnauthorizedDomainError';
    this.redirectUrl = redirectUrl;
  }
}

export class BlockedDomainError extends NklientError {
  redirectUrl?: string;

  constructor(redirectUrl?: string) {
    super(
      redirectUrl
        ? `Redirect to blocked domain: ${redirectUrl}`
        : 'Redirect to blocked domain',
      'BLOCKED_DOMAIN'
    );
    this.name = 'BlockedDomainError';
    this.redirectUrl = redirectUrl;
  }
}
