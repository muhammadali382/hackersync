/// <reference path="./types.d.ts" />
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface SanitizeOptions {
  inputPath: string;
  outputDir: string;
  dateRecorded?: string;
  schemaVersion?: number;
}

export interface FixtureMeta {
  sourceEndpoint: string;
  harEntryIndex: number;
  method: string;
  status: number;
  dateRecorded: string;
  schemaVersion: number;
  description: string;
}

export interface SanitizedFixture {
  _meta: FixtureMeta;
  request: {
    method: string;
    url: string;
    headers: Array<{ name: string; value: string }>;
    postData?: unknown;
  };
  response: {
    status: number;
    statusText: string;
    headers: Array<{ name: string; value: string }>;
    body: unknown;
  };
}

// Patterns that MUST NOT appear anywhere in the sanitized fixture
export const FORBIDDEN_PATTERNS = [
  /Bearer\s+[A-Za-z0-9._~+/-]+=*/i,
  /gh[pous]_[A-Za-z0-9_]{16,}/,
  /_hrank_session=[^;\s&]+/i,
  /Set-Cookie/i,
  /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/, // email addresses
  /1\d{2}\.\d{1,3}\.\d{1,3}\.\d{1,3}/, // IPv4 addresses
];

// Neutral Python snippet placeholder
export const NEUTRAL_PYTHON_CODE = '# Neutral test solution\ndef solve():\n    print("Hello, World!")\n';

/**
 * Masks values without deleting any keys.
 * Ensures the output has the exact same keys and value types as the input.
 */
export function sanitizeMaskValue(key: string, value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  const lowerKey = key.toLowerCase();

  // Handle specific known fields by key name while preserving exact types
  if (lowerKey === 'code' && typeof value === 'string') {
    return NEUTRAL_PYTHON_CODE;
  }

  if (['hacker_id', 'user_id', 'hackerid', 'userid'].includes(lowerKey)) {
    if (typeof value === 'number') return 999999;
    if (typeof value === 'string') return '999999';
    return value;
  }

  if (['hacker_username', 'username'].includes(lowerKey)) {
    if (typeof value === 'string') return 'test_hacker';
    return value;
  }

  if (['email'].includes(lowerKey)) {
    if (typeof value === 'string') return 'REDACTED_EMAIL';
    return value;
  }

  if (['cookie', 'set-cookie'].includes(lowerKey)) {
    if (typeof value === 'string') return 'REDACTED_COOKIE';
    return value;
  }

  if (['x-csrf-token', 'csrf_token', 'csrftoken'].includes(lowerKey)) {
    if (typeof value === 'string') return 'REDACTED_CSRF_TOKEN';
    return value;
  }

  if (lowerKey === 'authorization') {
    if (typeof value === 'string') return 'Bearer REDACTED_TOKEN';
    return value;
  }

  // Primitive strings: sanitize sensitive substrings while keeping string type
  if (typeof value === 'string') {
    let s = value;
    // Redact email addresses
    s = s.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, 'REDACTED_EMAIL');
    // Redact session tokens
    s = s.replace(/_hrank_session=[^;\s&]+/gi, '_hrank_session=REDACTED');
    s = s.replace(/gh[pous]_[A-Za-z0-9_]+/g, 'ghp_REDACTED_TOKEN_123456');
    s = s.replace(/Bearer\s+[A-Za-z0-9._~+/-]+/gi, 'Bearer REDACTED_TOKEN');
    // Redact IPs
    s = s.replace(/1\d{2}\.\d{1,3}\.\d{1,3}\.\d{1,3}/g, '0.0.0.0');
    return s;
  }

  // Arrays: recursively sanitize elements without changing length or order
  if (Array.isArray(value)) {
    return value.map((item, idx) => sanitizeMaskValue(String(idx), item));
  }

  // Objects: recursively sanitize every entry without deleting any key
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      result[k] = sanitizeMaskValue(k, v);
    }
    return result;
  }

  // Booleans, numbers, etc. remain unchanged
  return value;
}

/**
 * Masks headers array from HAR without deleting any header entry.
 */
export function sanitizeHeadersList(headers: Array<{ name: string; value: string }>): Array<{ name: string; value: string }> {
  return headers.map((h) => {
    const lower = h.name.toLowerCase();
    let maskedValue = h.value;
    if (lower === 'cookie' || lower === 'set-cookie') {
      maskedValue = 'REDACTED_COOKIE';
    } else if (lower === 'x-csrf-token') {
      maskedValue = 'REDACTED_CSRF_TOKEN';
    } else if (lower === 'authorization') {
      maskedValue = 'Bearer REDACTED_TOKEN';
    } else if (['newrelic', 'x-newrelic-id', 'tracestate', 'x-request-id'].includes(lower)) {
      maskedValue = 'REDACTED';
    } else if (lower === 'traceparent') {
      maskedValue = '00-00000000000000000000000000000000-0000000000000000-00';
    } else if (lower === 'user-agent') {
      maskedValue = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
    } else {
      maskedValue = sanitizeMaskValue(h.name, h.value) as string;
    }
    return {
      name: h.name,
      value: maskedValue,
    };
  });
}

/**
 * Runs regex leak verification on a serialized string.
 */
export function verifySanitizedPayload(payloadString: string): { safe: boolean; violations: string[] } {
  const violations: string[] = [];
  for (const pattern of FORBIDDEN_PATTERNS) {
    if (pattern.test(payloadString)) {
      violations.push(`Matches forbidden pattern: ${pattern.toString()}`);
    }
  }
  return {
    safe: violations.length === 0,
    violations,
  };
}

/**
 * Structural comparison: recursively checks that all keys and value types match exactly.
 * Returns array of differences (empty array = 100% structural and type match).
 */
export function compareKeySetsAndTypes(
  expected: unknown,
  actual: unknown,
  path = '$'
): string[] {
  const differences: string[] = [];

  if (expected === null) {
    if (actual !== null) {
      differences.push(`Type mismatch at ${path}: expected null, got ${typeof actual}`);
    }
    return differences;
  }

  if (actual === null) {
    differences.push(`Type mismatch at ${path}: expected ${typeof expected}, got null`);
    return differences;
  }

  const typeExp = typeof expected;
  const typeAct = typeof actual;
  if (typeExp !== typeAct) {
    differences.push(`Type mismatch at ${path}: expected ${typeExp}, got ${typeAct}`);
    return differences;
  }

  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) {
      differences.push(`Type mismatch at ${path}: expected array, got ${typeAct}`);
      return differences;
    }
    if (expected.length !== actual.length) {
      differences.push(`Array length mismatch at ${path}: expected ${expected.length}, got ${actual.length}`);
    }
    const len = Math.min(expected.length, actual.length);
    for (let i = 0; i < len; i++) {
      differences.push(...compareKeySetsAndTypes(expected[i], actual[i], `${path}[${i}]`));
    }
    return differences;
  }

  if (typeExp === 'object') {
    const expObj = expected as Record<string, unknown>;
    const actObj = actual as Record<string, unknown>;

    const expKeys = Object.keys(expObj).sort();
    const actKeys = Object.keys(actObj).sort();

    const missingKeys = expKeys.filter((k) => !actKeys.includes(k));
    const extraKeys = actKeys.filter((k) => !expKeys.includes(k));

    if (missingKeys.length > 0) {
      differences.push(`Missing keys at ${path}: ${missingKeys.join(', ')}`);
    }
    if (extraKeys.length > 0) {
      differences.push(`Extra keys at ${path}: ${extraKeys.join(', ')}`);
    }

    for (const k of expKeys) {
      if (k in actObj) {
        differences.push(...compareKeySetsAndTypes(expObj[k], actObj[k], `${path}.${k}`));
      }
    }
  }

  return differences;
}

export interface FixtureTargetConfig {
  harIndex: number;
  filename: string;
  description: string;
}

export const TARGET_FIXTURES: FixtureTargetConfig[] = [
  {
    harIndex: 8,
    filename: 'submission-submit.json',
    description: 'Initial submit response from HAR entry 8 (status: Processing, status_code: 3, solved: 0)',
  },
  {
    harIndex: 14,
    filename: 'submission-wrong-answer.json',
    description: 'Evaluated submission verdict from HAR entry 14 (status: Wrong Answer, status_code: 2, solved: 0)',
  },
  {
    harIndex: 35,
    filename: 'submission-accepted.json',
    description: 'Evaluated submission verdict from HAR entry 35 (status: Accepted, status_code: 2, solved: 1)',
  },
  {
    harIndex: 41,
    filename: 'submissions-list.json',
    description: 'Submissions history list for challenge from HAR entry 41',
  },
];

export function sanitizeEntry(
  entry: any,
  meta: {
    harIndex: number;
    filename: string;
    description: string;
    dateRecorded: string;
    schemaVersion: number;
  }
): { fixture: SanitizedFixture; rawResBody: unknown } {
  const method = entry.request.method;
  const rawUrl = entry.request.url;

  let sanitizedUrl = rawUrl;
  try {
    const u = new URL(rawUrl);
    u.searchParams.delete('_hrank_session');
    u.searchParams.delete('token');
    sanitizedUrl = u.toString();
  } catch {
    // Keep rawUrl
  }

  const reqHeaders = sanitizeHeadersList(entry.request.headers || []);
  const resHeaders = sanitizeHeadersList(entry.response.headers || []);

  let rawReqBody: unknown = null;
  if (entry.request.postData?.text) {
    try {
      rawReqBody = JSON.parse(entry.request.postData.text);
    } catch {
      rawReqBody = entry.request.postData.text;
    }
  }

  let rawResBody: unknown = null;
  if (entry.response.content?.text) {
    try {
      rawResBody = JSON.parse(entry.response.content.text);
    } catch {
      rawResBody = entry.response.content.text;
    }
  }

  const sanitizedReqBody = rawReqBody ? sanitizeMaskValue('postData', rawReqBody) : undefined;
  const sanitizedResBody = sanitizeMaskValue('responseBody', rawResBody);

  const fixture: SanitizedFixture = {
    _meta: {
      sourceEndpoint: sanitizedUrl,
      harEntryIndex: meta.harIndex,
      method,
      status: entry.response.status,
      dateRecorded: meta.dateRecorded,
      schemaVersion: meta.schemaVersion,
      description: meta.description,
    },
    request: {
      method,
      url: sanitizedUrl,
      headers: reqHeaders,
      ...(sanitizedReqBody !== undefined ? { postData: sanitizedReqBody } : {}),
    },
    response: {
      status: entry.response.status,
      statusText: entry.response.statusText || 'OK',
      headers: resHeaders,
      body: sanitizedResBody,
    },
  };

  const serialized = JSON.stringify(fixture, null, 2);
  const audit = verifySanitizedPayload(serialized);
  if (!audit.safe) {
    throw new Error(`Sanitization safety audit failed for entry ${meta.harIndex}:\n${audit.violations.join('\n')}`);
  }

  return { fixture, rawResBody };
}

/**
 * Runs validation suite comparing all target fixtures against the source HAR.
 */
export function runValidationSuite(harPath: string): {
  success: boolean;
  results: Array<{
    filename: string;
    harIndex: number;
    differences: string[];
    keysChecked: number;
  }>;
} {
  const content = fs.readFileSync(harPath, 'utf-8');
  const har = JSON.parse(content);
  const entries = har.log.entries;

  const results: Array<{
    filename: string;
    harIndex: number;
    differences: string[];
    keysChecked: number;
  }> = [];

  for (const target of TARGET_FIXTURES) {
    const entry = entries[target.harIndex];
    if (!entry) {
      throw new Error(`HAR entry ${target.harIndex} not found in ${harPath}`);
    }

    const { fixture, rawResBody } = sanitizeEntry(entry, {
      harIndex: target.harIndex,
      filename: target.filename,
      description: target.description,
      dateRecorded: '2026-10-31',
      schemaVersion: 1,
    });

    // Check request body structural match if present
    if (entry.request.postData?.text) {
      const rawReq = JSON.parse(entry.request.postData.text);
      const reqDiffs = compareKeySetsAndTypes(rawReq, fixture.request.postData, 'request.postData');
      if (reqDiffs.length > 0) {
        throw new Error(`Request structure mismatch in ${target.filename}:\n${reqDiffs.join('\n')}`);
      }
    }

    // Check response body structural match
    const resDiffs = compareKeySetsAndTypes(rawResBody, fixture.response.body, 'response.body');

    // Count keys in model
    let keyCount = 0;
    if (typeof rawResBody === 'object' && rawResBody !== null) {
      const m = (rawResBody as any).model || (rawResBody as any).models?.[0];
      if (m && typeof m === 'object') {
        keyCount = Object.keys(m).length;
      }
    }

    results.push({
      filename: target.filename,
      harIndex: target.harIndex,
      differences: resDiffs,
      keysChecked: keyCount,
    });
  }

  const allPassed = results.every((r) => r.differences.length === 0);
  return { success: allPassed, results };
}

// CLI entrypoint
if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const harFile = args[0] || 'private/raw-traffic.har';
  const outDir = args[1] || path.join(process.cwd(), 'tests', 'fixtures', 'hackerrank');

  if (!fs.existsSync(harFile)) {
    console.error(`HAR file not found: ${harFile}`);
    process.exit(1);
  }

  console.log(`Processing HAR: ${harFile}`);
  const harContent = fs.readFileSync(harFile, 'utf-8');
  const har = JSON.parse(harContent);
  const entries = har.log.entries;

  fs.mkdirSync(outDir, { recursive: true });

  for (const target of TARGET_FIXTURES) {
    const entry = entries[target.harIndex];
    const { fixture, rawResBody } = sanitizeEntry(entry, {
      harIndex: target.harIndex,
      filename: target.filename,
      description: target.description,
      dateRecorded: '2026-10-31',
      schemaVersion: 1,
    });

    // Run strict comparison
    const diffs = compareKeySetsAndTypes(rawResBody, fixture.response.body, 'response.body');
    if (diffs.length > 0) {
      console.error(`ERROR: Structural diff in ${target.filename}:\n`, diffs);
      process.exit(1);
    }

    const dest = path.join(outDir, target.filename);
    fs.writeFileSync(dest, JSON.stringify(fixture, null, 2), 'utf-8');
    console.log(`Generated: ${dest} (from HAR entry ${target.harIndex}) — 0 structural diffs`);
  }

  console.log('Regex audit passed! Zero keys deleted, values strictly masked.');
}
