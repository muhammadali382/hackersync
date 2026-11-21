import type { ClockPort } from './ports.ts';

// ============================================================================
// Types
// ============================================================================

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export type JsonObject = { [key: string]: JsonValue };
export type JsonArray = JsonValue[];

export interface LogEntry {
  t: number;
  level: LogLevel;
  code?: string | undefined;
  msg: string;
  data?: Record<string, JsonValue> | undefined;
}

export type LogSink = (entry: LogEntry) => void;

export interface LoggerOptions {
  clock: ClockPort;
  sink: LogSink;
  redact?: {
    additionalKeys?: string[] | undefined;
    additionalPatterns?: RegExp[] | undefined;
  };
}

export interface Logger {
  debug(msg: string, data?: Record<string, unknown>, code?: string): void;
  info(msg: string, data?: Record<string, unknown>, code?: string): void;
  warn(msg: string, data?: Record<string, unknown>, code?: string): void;
  error(msg: string, data?: Record<string, unknown>, code?: string): void;
}

// ============================================================================
// Redaction Configuration & Limits
// ============================================================================

export const REDACTED_MARKER = '[REDACTED]';
export const CIRCULAR_MARKER = '[CIRCULAR]';
export const DEPTH_EXCEEDED_MARKER = '[DEPTH_EXCEEDED]';
export const UNSERIALIZABLE_MARKER = '[UNSERIALIZABLE]';

// ReDoS mitigation: Cap string length at 2,000 chars before executing regexes.
// Certain regexes (e.g., JWT-like parts, emails) can experience polynomial/catastrophic
// backtracking on huge non-matching inputs (e.g. 80k+ chars of 'a' or 'a@'). Pre-capping at
// 2,000 characters bounds regex execution time to sub-millisecond O(1) while comfortably
// preserving secret detection across the final 500-character truncation boundary.
export const PRE_REDACT_MAX_STRING_LENGTH = 2000;
export const MAX_STRING_LENGTH = 500;
export const MAX_ARRAY_LENGTH = 20;
export const MAX_OBJECT_KEYS = 30;
export const MAX_DEPTH = 5;

// Key normalization and matching rules:
// Keys are normalized by converting to lowercase and stripping all non-alphanumeric characters.
// Substring matching applies to sensitive tokens, secrets, credentials, and session keys.
const SUBSTRING_REDACTED_KEYS = [
  'token',
  'secret',
  'password',
  'passwd',
  'authorization',
  'cookie',
  'csrf',
  'session',
  'apikey',
];

// Exact matching applies to context-dependent keys like 'code' or 'body', preventing
// innocent diagnostic fields like 'errorCode' and 'statusCode' from being redacted.
const EXACT_REDACTED_KEYS = new Set([
  'code',
  'body',
  'email',
  'username',
  'login',
  'hackerid',
  'userid',
  'devicecode',
  'usercode',
  'accesstoken',
  'refreshtoken',
]);

// Allowed SHA diagnostic keys (normalized):
// Commit and tree object hashes (40-hex or 64-hex) under these specific keys survive hex redaction.
const ALLOWED_SHA_KEYS = new Set(['sha', 'oid', 'commitsha', 'treesha', 'headsha', 'basetreesha']);

export function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function isSecretKey(key: string, additionalKeys?: string[]): boolean {
  const norm = normalizeKey(key);
  if (!norm) return false;

  for (const sub of SUBSTRING_REDACTED_KEYS) {
    if (norm.includes(sub)) {
      return true;
    }
  }

  if (EXACT_REDACTED_KEYS.has(norm)) {
    return true;
  }

  if (additionalKeys) {
    for (const addKey of additionalKeys) {
      const normAdd = normalizeKey(addKey);
      if (normAdd && (norm.includes(normAdd) || norm === normAdd)) {
        return true;
      }
    }
  }

  return false;
}

export const isRedactedKey = isSecretKey;

export function isAllowedShaKey(key: string | undefined): boolean {
  if (key === undefined) return false;
  return ALLOWED_SHA_KEYS.has(normalizeKey(key));
}

// ============================================================================
// Value Patterns
// ============================================================================

// 1. Bearer tokens: Bearer <anything>
const BEARER_PATTERN = /Bearer\s+[^\s,;'"]+/gi;

// 2. GitHub tokens: ghp_, gho_, ghu_, ghs_, ghr_, github_pat_
const GITHUB_TOKEN_PATTERN = /(?:gh[pousr]_[A-Za-z0-9_]{16,255}|github_pat_[A-Za-z0-9_]{16,255})/g;

// 3. JWT-like strings: three base64/base64url parts separated by dots
const JWT_PATTERN = /[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;

// 4. Email addresses
const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

// 5. Cookie header and session token patterns in strings
const COOKIE_HEADER_PATTERN = /(?:set-cookie|cookie):\s*[^\r\n]+/gi;
const HRANK_SESSION_PATTERN = /_hrank_session=[^\s;,]+/gi;

// 6. Sensitive query string parameters
const SENSITIVE_QUERY_PARAM_PATTERN =
  /([?&](?:token|access_token|refresh_token|secret|password|passwd|apikey|api_key|csrf|session|code)=)[^&\s,;'"]+/gi;

// 7. Hex pattern (32+ chars)
const HEX_PATTERN = /\b[0-9a-fA-F]{32,}\b/g;

// 8. Base64 / token candidate pattern:
// Matches continuous base64/alphanumeric strings of 32+ characters with optional = padding.
// Candidates are filtered through isBase64OrToken() to guarantee URL paths like
// '/rest/contests/master/challenges/py-hello-world/submissions/486422465' pass through unchanged.
const BASE64_CANDIDATE_PATTERN = /\b[A-Za-z0-9+/]{32,}={0,2}(?=[^A-Za-z0-9+/=]|$)/g;

export function isBase64OrToken(candidate: string): boolean {
  if (candidate.length < 32) return false;

  const slashCount = (candidate.match(/\//g) || []).length;
  // URL and file paths have 3 or more "/" separators
  if (slashCount > 2) {
    return false;
  }

  // Case 1: contains base64-specific symbols (+ or =)
  if (candidate.includes('+') || candidate.includes('=')) {
    return true;
  }

  // Case 2: high-entropy alphanumeric token: must have mixed case (uppercase + lowercase) AND digits
  const hasUpper = /[A-Z]/.test(candidate);
  const hasLower = /[a-z]/.test(candidate);
  const hasDigit = /[0-9]/.test(candidate);

  if (hasUpper && hasLower && hasDigit) {
    return true;
  }

  return false;
}

// ============================================================================
// Redaction Functions
// ============================================================================

export interface RedactStringOptions {
  allowSha?: boolean | undefined;
  extraPatterns?: RegExp[] | undefined;
}

export function redactString(str: string, options?: RedactStringOptions): string {
  let result = str;

  // 1. ReDoS defense: cap string length at 2,000 characters before any regex execution
  if (result.length > PRE_REDACT_MAX_STRING_LENGTH) {
    result = result.slice(0, PRE_REDACT_MAX_STRING_LENGTH);
  }

  const allowSha = options?.allowSha === true;

  // 2. Bearer tokens
  result = result.replace(BEARER_PATTERN, REDACTED_MARKER);

  // 3. GitHub tokens
  result = result.replace(GITHUB_TOKEN_PATTERN, REDACTED_MARKER);

  // 4. JWT-like strings
  result = result.replace(JWT_PATTERN, REDACTED_MARKER);

  // 5. Email addresses
  result = result.replace(EMAIL_PATTERN, REDACTED_MARKER);

  // 6. Cookie headers and session tokens in strings
  result = result.replace(COOKIE_HEADER_PATTERN, REDACTED_MARKER);
  result = result.replace(HRANK_SESSION_PATTERN, `_hrank_session=${REDACTED_MARKER}`);

  // 7. Sensitive query parameters
  result = result.replace(SENSITIVE_QUERY_PARAM_PATTERN, `$1${REDACTED_MARKER}`);

  // 8. Hex strings (32+ chars)
  // If under an allowed SHA key (e.g. sha, oid, commitSha), 40-hex and 64-hex hashes survive
  result = result.replace(HEX_PATTERN, (match) => {
    if (allowSha && (match.length === 40 || match.length === 64)) {
      return match;
    }
    return REDACTED_MARKER;
  });

  // 9. Base64 / high-entropy token pattern (distinguished from URL paths)
  result = result.replace(BASE64_CANDIDATE_PATTERN, (match) => {
    if (isBase64OrToken(match)) {
      return REDACTED_MARKER;
    }
    return match;
  });

  // 10. Extra custom patterns if configured
  if (options?.extraPatterns) {
    for (const pattern of options.extraPatterns) {
      result = result.replace(pattern, REDACTED_MARKER);
    }
  }

  // 11. Truncate to maximum allowed length (500 chars)
  if (result.length > MAX_STRING_LENGTH) {
    result = result.slice(0, MAX_STRING_LENGTH);
  }

  return result;
}

function walkValue(
  value: unknown,
  key: string | undefined,
  depth: number,
  activeStack: Set<object>,
  additionalKeys?: string[],
  extraPatterns?: RegExp[]
): JsonValue {
  // If property key matches redacted keys, mask entire value immediately
  if (key !== undefined && isRedactedKey(key, additionalKeys)) {
    return REDACTED_MARKER;
  }

  if (depth > MAX_DEPTH) {
    return DEPTH_EXCEEDED_MARKER;
  }

  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value === 'string') {
    const allowSha = isAllowedShaKey(key);
    return redactString(value, { allowSha, extraPatterns });
  }

  if (typeof value === 'bigint') {
    return `${value.toString()}n`;
  }

  if (typeof value === 'function') {
    return '[Function]';
  }

  if (typeof value === 'symbol') {
    return value.toString();
  }

  if (value instanceof Error) {
    const safeName = value.name || 'Error';
    const safeMsg = redactString(value.message || '', { extraPatterns });
    return `[${safeName}: ${safeMsg}]`;
  }

  // Object or Array: cycle detection uses path stack (activeStack)
  // Objects are added upon entry and removed upon exit, allowing shared (DAG) objects
  // without false circular markers.
  if (typeof value === 'object') {
    if (activeStack.has(value)) {
      return CIRCULAR_MARKER;
    }
    activeStack.add(value);

    try {
      if (Array.isArray(value)) {
        const sliced = value.slice(0, MAX_ARRAY_LENGTH);
        const result: JsonValue[] = [];
        for (const item of sliced) {
          result.push(
            walkValue(item, undefined, depth + 1, activeStack, additionalKeys, extraPatterns)
          );
        }
        return result;
      }

      // Generic Record / Object
      const result: JsonObject = {};
      const entries = Object.entries(value).slice(0, MAX_OBJECT_KEYS);

      for (const [propKey, propVal] of entries) {
        const safePropKey = redactString(propKey, { extraPatterns });
        result[safePropKey] = walkValue(
          propVal,
          propKey,
          depth + 1,
          activeStack,
          additionalKeys,
          extraPatterns
        );
      }
      return result;
    } finally {
      activeStack.delete(value);
    }
  }

  return null;
}

// ============================================================================
// Factory
// ============================================================================

export function createLogger(options: LoggerOptions): Logger {
  const { clock, sink, redact } = options;
  const additionalKeys = redact?.additionalKeys;
  const extraPatterns = redact?.additionalPatterns;

  const emit = (
    level: LogLevel,
    msg: string,
    data?: Record<string, unknown>,
    code?: string
  ): void => {
    let safeMsg: string;
    try {
      safeMsg = typeof msg === 'string' ? redactString(msg, { extraPatterns }) : String(msg);
    } catch {
      safeMsg = '[UNSERIALIZABLE_MSG]';
    }

    let safeData: Record<string, JsonValue> | undefined = undefined;

    if (data !== undefined && data !== null && typeof data === 'object') {
      try {
        const activeStack = new Set<object>();
        const walked = walkValue(data, undefined, 0, activeStack, additionalKeys, extraPatterns);
        if (typeof walked === 'object' && walked !== null && !Array.isArray(walked)) {
          safeData = walked as Record<string, JsonValue>;
        }
      } catch {
        // Logger must never throw: on failure emit with _logError: '[UNSERIALIZABLE]'
        safeData = { _logError: UNSERIALIZABLE_MARKER };
      }
    }

    const entry: LogEntry = {
      t: clock.now(),
      level,
      ...(code !== undefined ? { code } : {}),
      msg: safeMsg,
      ...(safeData !== undefined ? { data: safeData } : {}),
    };

    try {
      sink(entry);
    } catch {
      // Invariant: logger never throws to caller
    }
  };

  return {
    debug(msg: string, data?: Record<string, unknown>, code?: string): void {
      emit('debug', msg, data, code);
    },
    info(msg: string, data?: Record<string, unknown>, code?: string): void {
      emit('info', msg, data, code);
    },
    warn(msg: string, data?: Record<string, unknown>, code?: string): void {
      emit('warn', msg, data, code);
    },
    error(msg: string, data?: Record<string, unknown>, code?: string): void {
      emit('error', msg, data, code);
    },
  };
}
