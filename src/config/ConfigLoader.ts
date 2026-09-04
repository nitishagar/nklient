import * as fs from 'fs';
import { ClientConfig } from '../types';

// Zero-dependency client-config validator. Field contract (types, ranges,
// defaults) mirrors the former Ajv JSON schema exactly; scalar coercions
// below replicate the coercions Ajv `coerceTypes` observably performed
// (probed 2026-09-04 against Ajv 8 — see TEST_VALIDATION_R5a):
// integer fields accept trimmed digit strings ("5000" -> 5000, "5.0" -> 5),
// booleans (true -> 1, false -> 0) and null (-> 0); booleans accept
// true/1/"true" and false/0/"false"; strings accept numbers/booleans via
// String() and null as "". Anything else is strict. `rejectUnauthorized`
// is deliberately NOT a config key (unknown keys are rejected, as before).
const TOP_LEVEL_KEYS = [
  'baseUrl', 'defaultHeaders', 'timeout', 'maxRedirects', 'retry',
  'keepAlive', 'cookies', 'followRedirects', 'decompress',
  'allowHttpsToHttp', 'blockPrivateNetworks', 'allowedDomains', 'blockedDomains'
];

const RETRY_KEYS = ['attempts', 'delay', 'maxDelay', 'retryOnStatusCodes', 'backoffMultiplier'];

const BOOLEAN_KEYS = [
  'keepAlive', 'cookies', 'followRedirects', 'decompress',
  'allowHttpsToHttp', 'blockPrivateNetworks'
];

const STRING_ARRAY_KEYS = ['allowedDomains', 'blockedDomains'];

function fail(path: string, message: string): never {
  throw new Error(`Invalid configuration: ${path}: ${message}`);
}

function isPlainObject(value: any): boolean {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function coerceInteger(value: any, path: string): number {
  let num = value;
  if (typeof num === 'string') {
    if (num.trim() === '') {
      fail(path, 'must be integer');
    }
    num = Number(num);
  } else if (typeof num === 'boolean') {
    num = num ? 1 : 0;
  } else if (num === null) {
    num = 0;
  }
  if (typeof num !== 'number' || !Number.isInteger(num)) {
    fail(path, 'must be integer');
  }
  return num;
}

function coerceNumber(value: any, path: string): number {
  let num = value;
  if (typeof num === 'string') {
    if (num.trim() === '') {
      fail(path, 'must be number');
    }
    num = Number(num);
  } else if (typeof num === 'boolean') {
    num = num ? 1 : 0;
  } else if (num === null) {
    num = 0;
  }
  if (typeof num !== 'number' || Number.isNaN(num)) {
    fail(path, 'must be number');
  }
  return num;
}

function checkMin(num: number, min: number, path: string): void {
  if (num < min) {
    fail(path, `must be >= ${min}`);
  }
}

function checkMax(num: number, max: number, path: string): void {
  if (num > max) {
    fail(path, `must be <= ${max}`);
  }
}

function coerceBoolean(value: any, path: string): boolean {
  if (value === true || value === 1 || value === 'true') {
    return true;
  }
  if (value === false || value === 0 || value === 'false') {
    return false;
  }
  fail(path, 'must be boolean');
}

function coerceString(value: any, path: string): string {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value === null) {
    return '';
  }
  fail(path, 'must be string');
}

function checkUri(value: any, path: string): string {
  const text = typeof value === 'string' ? value : String(value);
  if (!isAbsoluteUri(text)) {
    fail(path, 'must match format "uri"');
  }
  return text;
}

function isAbsoluteUri(text: string): boolean {
  let parsed: URL | null = null;
  try {
    parsed = new URL(text);
  } catch (_err) {
    parsed = null;
  }
  return parsed !== null;
}

function checkIntField(
  input: Record<string, any>, key: string, min: number, path: string, out: Record<string, any>
): void {
  if (input[key] !== undefined) {
    const num = coerceInteger(input[key], path);
    checkMin(num, min, path);
    out[key] = num;
  }
}

function validateRetry(input: any): Record<string, any> {
  if (!isPlainObject(input)) {
    fail('/retry', 'must be object');
  }
  for (const key of Object.keys(input)) {
    if (!RETRY_KEYS.includes(key)) {
      fail('/retry', 'must NOT have additional properties');
    }
  }
  const retry: Record<string, any> = {};
  checkIntField(input, 'attempts', 0, '/retry/attempts', retry);
  checkIntField(input, 'delay', 0, '/retry/delay', retry);
  checkIntField(input, 'maxDelay', 0, '/retry/maxDelay', retry);
  if (input.retryOnStatusCodes !== undefined) {
    if (!Array.isArray(input.retryOnStatusCodes)) {
      fail('/retry/retryOnStatusCodes', 'must be array');
    }
    retry.retryOnStatusCodes = input.retryOnStatusCodes.map((item: any, index: number) => {
      const code = coerceInteger(item, `/retry/retryOnStatusCodes/${index}`);
      checkMin(code, 100, `/retry/retryOnStatusCodes/${index}`);
      checkMax(code, 599, `/retry/retryOnStatusCodes/${index}`);
      return code;
    });
  }
  if (input.backoffMultiplier !== undefined) {
    const mult = coerceNumber(input.backoffMultiplier, '/retry/backoffMultiplier');
    checkMin(mult, 1, '/retry/backoffMultiplier');
    retry.backoffMultiplier = mult;
  }
  return retry;
}

function validateClientConfig(input: any): Record<string, any> {
  if (!isPlainObject(input)) {
    fail('root', 'must be object');
  }
  for (const key of Object.keys(input)) {
    if (!TOP_LEVEL_KEYS.includes(key)) {
      fail('root', 'must NOT have additional properties');
    }
  }
  const out: Record<string, any> = {};
  if (input.baseUrl !== undefined) {
    out.baseUrl = checkUri(input.baseUrl, '/baseUrl');
  }
  if (input.defaultHeaders !== undefined) {
    if (!isPlainObject(input.defaultHeaders)) {
      fail('/defaultHeaders', 'must be object');
    }
    const headers: Record<string, string> = {};
    for (const key of Object.keys(input.defaultHeaders)) {
      headers[key] = coerceString(input.defaultHeaders[key], `/defaultHeaders/${key}`);
    }
    out.defaultHeaders = headers;
  }
  checkIntField(input, 'timeout', 0, '/timeout', out);
  checkIntField(input, 'maxRedirects', 0, '/maxRedirects', out);
  if (input.retry !== undefined) {
    out.retry = validateRetry(input.retry);
  }
  for (const key of BOOLEAN_KEYS) {
    if (input[key] !== undefined) {
      out[key] = coerceBoolean(input[key], `/${key}`);
    }
  }
  for (const key of STRING_ARRAY_KEYS) {
    if (input[key] !== undefined) {
      if (!Array.isArray(input[key])) {
        fail(`/${key}`, 'must be array');
      }
      out[key] = input[key].map((item: any, index: number) => coerceString(item, `/${key}/${index}`));
    }
  }
  return out;
}

function assertFiniteNumbers(value: any, path = 'root'): void {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new Error(`Invalid configuration: ${path} must be a finite number`);
  }
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      assertFiniteNumbers(value[key], `${path}.${key}`);
    }
  }
}

class ConfigLoader {
  loadConfig(config: Record<string, any>): ClientConfig {
    // JSON round-trip maps NaN/Infinity to null, which integer coercion
    // would silently turn into 0 — reject non-finite numbers up front on
    // the original object so they surface as Invalid configuration instead.
    assertFiniteNumbers(config);
    const validated = validateClientConfig(config);
    const defaultConfig = this.getDefaultConfig();
    return this.mergeConfigs(defaultConfig, validated);
  }

  getDefaultConfig(): ClientConfig {
    return {
      baseUrl: '',
      defaultHeaders: {},
      timeout: 30000,
      maxRedirects: 5,
      retry: {
        attempts: 1,
        delay: 1000,
        maxDelay: 30000,
        retryOnStatusCodes: [408, 429, 500, 502, 503, 504],
        backoffMultiplier: 2
      },
      keepAlive: true,
      cookies: false,
      followRedirects: true,
      decompress: true,
      allowHttpsToHttp: false,
      blockPrivateNetworks: true,
      allowedDomains: [],
      blockedDomains: []
    };
  }

  mergeConfigs(defaults: ClientConfig, userConfig: Record<string, any>): ClientConfig {
    const merged: any = { ...defaults };
    for (const key in userConfig) {
      if (Object.prototype.hasOwnProperty.call(userConfig, key)) {
        if (typeof userConfig[key] === 'object' && !Array.isArray(userConfig[key]) && userConfig[key] !== null) {
          merged[key] = { ...(defaults as any)[key], ...userConfig[key] };
        } else {
          merged[key] = userConfig[key];
        }
      }
    }
    return merged;
  }

  loadFromFile(filePath: string): ClientConfig {
    try {
      const configContent = fs.readFileSync(filePath, 'utf8');
      const config = JSON.parse(configContent) as Record<string, any>;
      return this.loadConfig(config);
    } catch (error: any) {
      if (error.code === 'ENOENT') {
        throw new Error(`Configuration file not found: ${filePath}`);
      } else if (error instanceof SyntaxError) {
        throw new Error(`Invalid JSON in configuration file: ${error.message}`);
      }
      throw error;
    }
  }
}

export = ConfigLoader;
