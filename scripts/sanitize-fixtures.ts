import * as fs from 'node:fs';
import * as path from 'node:path';

export interface SanitizeOptions {
  privateDir: string;
  outputDir: string;
  dateRecorded?: string;
  schemaVersion?: number;
}

export interface FixtureMeta {
  sourceHar: string;
  sourceEndpoint: string;
  sourceType: 'rest_api' | 'embedded_html_initial_state';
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
export const NEUTRAL_PYTHON_CODE =
  '# Neutral test solution\ndef solve():\n    print("Hello, World!")\n';
export const NEUTRAL_PROBLEM_STATEMENT =
  '<p>Neutral problem statement placeholder for testing.</p>';
export const NEUTRAL_PROBLEM_STATEMENT_MD =
  'Neutral problem statement markdown placeholder for testing.';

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

  if (['body_html'].includes(lowerKey) && typeof value === 'string') {
    return NEUTRAL_PROBLEM_STATEMENT;
  }

  if (['problem_statement'].includes(lowerKey) && typeof value === 'string') {
    return NEUTRAL_PROBLEM_STATEMENT_MD;
  }

  if (['output_format'].includes(lowerKey) && typeof value === 'string') {
    return 'Neutral output format placeholder.';
  }

  if (['author_name'].includes(lowerKey) && typeof value === 'string') {
    return 'test_author';
  }

  if (['author_avatar', 'avatar'].includes(lowerKey) && typeof value === 'string') {
    return 'https://hrcdn.net/fcore/assets/avatar-placeholder.png';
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
    // Redact known username from recordings
    s = s.replace(/ezbpetter/g, 'test_hacker');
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
export function sanitizeHeadersList(
  headers: Array<{ name: string; value: string }>
): Array<{ name: string; value: string }> {
  return headers.map((h) => {
    const lower = h.name.toLowerCase();
    let maskedValue: string;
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
export function verifySanitizedPayload(payloadString: string): {
  safe: boolean;
  violations: string[];
} {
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
export function compareKeySetsAndTypes(expected: unknown, actual: unknown, path = '$'): string[] {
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
      differences.push(
        `Array length mismatch at ${path}: expected ${expected.length}, got ${actual.length}`
      );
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
  harFile: string;
  harIndex: number;
  filename: string;
  sourceType: 'rest_api' | 'embedded_html_initial_state';
  description: string;
  customExtractor?: (entry: any) => { rawReqBody?: unknown; rawResBody: unknown; reqUrl?: string };
}

export const TARGET_FIXTURES: FixtureTargetConfig[] = [
  {
    harFile: 'raw-traffic.har',
    harIndex: 8,
    filename: 'submission-submit.json',
    sourceType: 'rest_api',
    description:
      'Initial submit response from raw-traffic.har entry 8 (status: Processing, status_code: 3, solved: 0)',
  },
  {
    harFile: 'raw-traffic.har',
    harIndex: 14,
    filename: 'submission-wrong-answer.json',
    sourceType: 'rest_api',
    description:
      'Evaluated submission verdict from raw-traffic.har entry 14 (status: Wrong Answer, status_code: 2, solved: 0)',
  },
  {
    harFile: 'raw-traffic.har',
    harIndex: 35,
    filename: 'submission-accepted.json',
    sourceType: 'rest_api',
    description:
      'Evaluated submission verdict from raw-traffic.har entry 35 (status: Accepted, status_code: 2, solved: 1)',
  },
  {
    harFile: 'raw-traffic.har',
    harIndex: 41,
    filename: 'submissions-list.json',
    sourceType: 'rest_api',
    description: 'Submissions history list for challenge from raw-traffic.har entry 41',
  },
  {
    harFile: 'errors.har',
    harIndex: 261,
    filename: 'submissions-global-list.json',
    sourceType: 'rest_api',
    description:
      'Global submissions history list from errors.har entry 261 (status: 200, GET /rest/contests/master/submissions)',
  },
  {
    harFile: 'errors.har',
    harIndex: 526,
    filename: 'submission-compilation-error.json',
    sourceType: 'rest_api',
    description:
      'Compilation error verdict from errors.har entry 526 (status: Compilation error, status_code: 2, solved: 0, compile_status: 1)',
  },
  {
    harFile: 'errors.har',
    harIndex: 565,
    filename: 'submission-timeout.json',
    sourceType: 'rest_api',
    description:
      'Timeout verdict from errors.har entry 565 (status: Terminated due to timeout, status_code: 1, solved: 0)',
  },
  {
    harFile: 'errors.har',
    harIndex: 572,
    filename: 'submission-runtime-error.json',
    sourceType: 'rest_api',
    description:
      'Runtime error verdict from errors.har entry 572 (status: Runtime Error, status_code: 1, solved: 0)',
  },
  {
    harFile: 'partial.har',
    harIndex: 8,
    filename: 'submission-partial-score.json',
    sourceType: 'rest_api',
    description:
      'Partial score submission from partial.har entry 8 (status: Wrong Answer, status_code: 1, solved: 0, score: 0.25)',
  },
  {
    harFile: 'other_language.har',
    harIndex: 12,
    filename: 'submission-cpp20.json',
    sourceType: 'rest_api',
    description: 'C++20 submission verdict from other_language.har entry 12 (language: cpp20)',
  },
  {
    harFile: 'problem_page.har',
    harIndex: 73,
    filename: 'challenge-details.json',
    sourceType: 'embedded_html_initial_state',
    description:
      "Challenge detail object extracted directly from embedded initial-state script #9 (community.challenges.challenge['master/cpp-hello-world'].detail) in problem_page.har entry #73. Masked values only, zero synthetic wrapping.",
    customExtractor: (entry: any) => {
      const html = entry.response.content.text;
      const scriptRegex = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
      let match: RegExpExecArray | null;
      let scriptIndex = 0;
      let rawDetail: unknown = null;
      while ((match = scriptRegex.exec(html)) !== null) {
        scriptIndex++;
        if (scriptIndex === 9 && match[1]) {
          const parsed = JSON.parse(decodeURIComponent(match[1].trim()));
          rawDetail = parsed.community?.challenges?.challenge?.['master/cpp-hello-world']?.detail;
          break;
        }
      }
      if (!rawDetail) {
        throw new Error('Could not locate challenge detail inside problem_page.har entry 73');
      }
      return {
        rawResBody: rawDetail,
        reqUrl: 'https://www.hackerrank.com/challenges/cpp-hello-world/problem?isFullScreen=true',
      };
    },
  },
  {
    harFile: 'history.har',
    harIndex: 56,
    filename: 'challenge-details-rest.json',
    sourceType: 'rest_api',
    description:
      'Standalone REST challenge details response from history.har entry 56 (GET /rest/contests/master/challenges/py-if-else/, status: 200; Risk R6 provenance caveat). Masked values only, zero synthetic wrapping.',
  },
];

export function sanitizeEntry(
  entry: any,
  meta: {
    harFile: string;
    harIndex: number;
    filename: string;
    sourceType: 'rest_api' | 'embedded_html_initial_state';
    description: string;
    dateRecorded: string;
    schemaVersion: number;
    customExtractor?:
      ((entry: any) => { rawReqBody?: unknown; rawResBody: unknown; reqUrl?: string }) | undefined;
  }
): { fixture: SanitizedFixture; rawResBody: unknown } {
  let rawReqBody: unknown = null;
  let rawResBody: unknown = null;
  let rawUrl = entry.request.url;

  if (meta.customExtractor) {
    const extracted = meta.customExtractor(entry);
    rawResBody = extracted.rawResBody;
    if (extracted.rawReqBody !== undefined) rawReqBody = extracted.rawReqBody;
    if (extracted.reqUrl) rawUrl = extracted.reqUrl;
  } else {
    if (entry.request.postData?.text) {
      try {
        rawReqBody = JSON.parse(entry.request.postData.text);
      } catch {
        rawReqBody = entry.request.postData.text;
      }
    }
    if (entry.response.content?.text) {
      try {
        rawResBody = JSON.parse(entry.response.content.text);
      } catch {
        rawResBody = entry.response.content.text;
      }
    }
  }

  const method = entry.request.method;

  let sanitizedUrl = rawUrl;
  try {
    const u = new URL(rawUrl);
    u.searchParams.delete('_hrank_session');
    u.searchParams.delete('token');
    sanitizedUrl = u.toString().replace(/ezbpetter/g, 'test_hacker');
  } catch {
    sanitizedUrl = sanitizedUrl.replace(/ezbpetter/g, 'test_hacker');
  }

  const reqHeaders = sanitizeHeadersList(entry.request.headers || []);
  const resHeaders = sanitizeHeadersList(entry.response.headers || []);

  const sanitizedReqBody = rawReqBody ? sanitizeMaskValue('postData', rawReqBody) : undefined;
  const sanitizedResBody = sanitizeMaskValue('responseBody', rawResBody);

  const fixture: SanitizedFixture = {
    _meta: {
      sourceHar: meta.harFile,
      sourceEndpoint: sanitizedUrl,
      sourceType: meta.sourceType,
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
    throw new Error(
      `Sanitization safety audit failed for entry ${meta.harIndex} (${meta.harFile}):\n${audit.violations.join('\n')}`
    );
  }

  return { fixture, rawResBody };
}

// CLI entrypoint
if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const privateDir = args[0] || path.join(process.cwd(), 'private');
  const outDir = args[1] || path.join(process.cwd(), 'tests', 'fixtures', 'hackerrank');

  if (!fs.existsSync(privateDir)) {
    console.error(`Private dir not found: ${privateDir}`);
    process.exit(1);
  }

  fs.mkdirSync(outDir, { recursive: true });

  console.log(`Processing HAR files from: ${privateDir}`);
  for (const target of TARGET_FIXTURES) {
    const harPath = path.join(privateDir, target.harFile);
    if (!fs.existsSync(harPath)) {
      console.error(`Required HAR file missing: ${harPath}`);
      process.exit(1);
    }

    const harContent = fs.readFileSync(harPath, 'utf-8');
    const har = JSON.parse(harContent);
    const entry = har.log.entries[target.harIndex];
    if (!entry) {
      console.error(`Entry ${target.harIndex} missing in ${target.harFile}`);
      process.exit(1);
    }

    const { fixture, rawResBody } = sanitizeEntry(entry, {
      harFile: target.harFile,
      harIndex: target.harIndex,
      filename: target.filename,
      sourceType: target.sourceType,
      description: target.description,
      dateRecorded: '2026-10-31',
      schemaVersion: 1,
      customExtractor: target.customExtractor,
    });

    // Run strict comparison
    const diffs = compareKeySetsAndTypes(rawResBody, fixture.response.body, 'response.body');
    if (diffs.length > 0) {
      console.error(`ERROR: Structural diff in ${target.filename}:\n`, diffs);
      process.exit(1);
    }

    const dest = path.join(outDir, target.filename);
    fs.writeFileSync(dest, JSON.stringify(fixture, null, 2), 'utf-8');
    console.log(
      `Generated: ${target.filename} (from ${target.harFile} entry ${target.harIndex}) — 0 structural diffs`
    );
  }

  console.log(
    `\nAll ${TARGET_FIXTURES.length} fixtures generated! Regex audit passed! Zero keys deleted, values strictly masked.`
  );
}
