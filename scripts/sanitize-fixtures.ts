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
    headers: Record<string, string>;
    postData?: unknown;
  };
  response: {
    status: number;
    statusText: string;
    headers: Record<string, string>;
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

// Sensitive header names to completely drop
const FORBIDDEN_HEADERS = new Set([
  'cookie',
  'set-cookie',
  'authorization',
  'x-csrf-token',
  'cf-ray',
  'cf-connecting-ip',
  'cf-ipcountry',
  'x-real-ip',
  'x-forwarded-for',
  'x-user-agent',
  'traceparent',
  'x-datadog-trace-id',
  'x-datadog-parent-id',
]);

export function sanitizeHeaders(headers: Array<{ name: string; value: string }>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const h of headers) {
    const lower = h.name.toLowerCase();
    if (!FORBIDDEN_HEADERS.has(lower)) {
      result[lower] = h.value;
    }
  }
  return result;
}

export function sanitizeValue(value: unknown): unknown {
  if (typeof value === 'string') {
    // Redact emails
    let cleaned = value.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, 'REDACTED_EMAIL');
    // Redact session cookies and tokens
    cleaned = cleaned.replace(/_hrank_session=[^;\s&]+/gi, '_hrank_session=REDACTED');
    cleaned = cleaned.replace(/gh[pous]_[A-Za-z0-9_]+/g, 'ghp_REDACTED_TOKEN_123456');
    // Redact Bearer tokens
    cleaned = cleaned.replace(/Bearer\s+[A-Za-z0-9._~+/-]+/gi, 'Bearer REDACTED_TOKEN');
    return cleaned;
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeValue);
  }
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      const lowerKey = k.toLowerCase();
      if (['cookie', 'set-cookie', 'authorization', 'csrf_token', 'csrftoken'].includes(lowerKey)) {
        continue;
      }
      if (lowerKey === 'code' && typeof v === 'string') {
        copy[k] = '// Safe neutral fixture code\nfunction solve(): void {\n  // Solution placeholder\n}\n';
      } else if (['hacker_id', 'user_id', 'hackerid', 'userid'].includes(lowerKey)) {
        copy[k] = 999999;
      } else if (['username', 'hacker_username', 'hacker'].includes(lowerKey) && typeof v === 'string') {
        copy[k] = 'test_hacker';
      } else if (['email'].includes(lowerKey)) {
        copy[k] = 'REDACTED_EMAIL';
      } else {
        copy[k] = sanitizeValue(v);
      }
    }
    return copy;
  }
  return value;
}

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

export function parseHar(harContent: string): any {
  return JSON.parse(harContent);
}

export function sanitizeHar(harJson: any, options: SanitizeOptions): SanitizedFixture[] {
  const entries = harJson?.log?.entries || [];
  const results: SanitizedFixture[] = [];
  const dateRecorded = options.dateRecorded || new Date().toISOString().split('T')[0];
  const schemaVersion = options.schemaVersion || 1;

  for (const entry of entries) {
    const reqUrl = entry.request?.url || '';
    if (!reqUrl.includes('hackerrank.com')) {
      continue;
    }

    const method = entry.request?.method || 'GET';
    const status = entry.response?.status || 200;
    const reqHeaders = sanitizeHeaders(entry.request?.headers || []);
    const resHeaders = sanitizeHeaders(entry.response?.headers || []);

    let parsedResBody: unknown = null;
    const resText = entry.response?.content?.text;
    if (resText) {
      try {
        parsedResBody = JSON.parse(resText);
      } catch {
        parsedResBody = resText;
      }
    }

    let parsedReqBody: unknown = null;
    const reqText = entry.request?.postData?.text;
    if (reqText) {
      try {
        parsedReqBody = JSON.parse(reqText);
      } catch {
        parsedReqBody = reqText;
      }
    }

    const sanitizedReqBody = sanitizeValue(parsedReqBody);
    const sanitizedResBody = sanitizeValue(parsedResBody);

    // Sanitize URL query parameters
    let sanitizedUrl = reqUrl;
    try {
      const u = new URL(reqUrl);
      u.searchParams.delete('_hrank_session');
      u.searchParams.delete('token');
      sanitizedUrl = u.toString();
    } catch {
      // Keep as-is if URL parse fails
    }

    const fixture: SanitizedFixture = {
      _meta: {
        sourceEndpoint: sanitizedUrl,
        method,
        status,
        dateRecorded,
        schemaVersion,
        description: `Sanitized fixture for ${method} ${sanitizedUrl}`,
      },
      request: {
        method,
        url: sanitizedUrl,
        headers: reqHeaders,
        ...(sanitizedReqBody ? { postData: sanitizedReqBody } : {}),
      },
      response: {
        status,
        statusText: entry.response?.statusText || 'OK',
        headers: resHeaders,
        body: sanitizedResBody,
      },
    };

    const fixtureStr = JSON.stringify(fixture, null, 2);
    const audit = verifySanitizedPayload(fixtureStr);
    if (!audit.safe) {
      throw new Error(`Sanitization failed safety audit for ${sanitizedUrl}:\n${audit.violations.join('\n')}`);
    }

    results.push(fixture);
  }

  return results;
}

// Self-test runner
export function runSelfTest(): boolean {
  console.log('Running sanitize-fixtures self-test...');

  const mockHar = {
    log: {
      entries: [
        {
          request: {
            method: 'POST',
            url: 'https://www.hackerrank.com/rest/contests/master/challenges/solve-me-first/submissions',
            headers: [
              { name: 'Cookie', value: '_hrank_session=secret123456abcdef; user=john' },
              { name: 'Authorization', value: 'Bearer github_pat_1234567890abcdef' },
              { name: 'x-csrf-token', value: 'secret_csrf' },
              { name: 'Content-Type', value: 'application/json' },
            ],
            postData: {
              text: JSON.stringify({
                code: 'def solve(): return secret_user_code()',
                language: 'python3',
                user_id: 12345,
                email: 'realuser@gmail.com',
                username: 'john_doe',
              }),
            },
          },
          response: {
            status: 200,
            statusText: 'OK',
            headers: [
              { name: 'Set-Cookie', value: '_hrank_session=newsecret; Secure; HttpOnly' },
              { name: 'Content-Type', value: 'application/json' },
            ],
            content: {
              text: JSON.stringify({
                model: {
                  id: 987654,
                  status: 'Accepted',
                  hacker_id: 12345,
                  code: 'secret_solution_code',
                },
              }),
            },
          },
        },
      ],
    },
  };

  const fixtures = sanitizeHar(mockHar, {
    inputPath: 'test.har',
    outputDir: 'tests/fixtures/hackerrank',
    dateRecorded: '2026-10-31',
    schemaVersion: 1,
  });

  if (fixtures.length !== 1) {
    throw new Error(`Expected 1 fixture, got ${fixtures.length}`);
  }

  const outputStr = JSON.stringify(fixtures[0], null, 2);
  const audit = verifySanitizedPayload(outputStr);
  if (!audit.safe) {
    throw new Error(`Audit failed:\n${audit.violations.join('\n')}`);
  }

  if (outputStr.includes('secret123456abcdef') || outputStr.includes('realuser@gmail.com') || outputStr.includes('Set-Cookie')) {
    throw new Error('Leak detected in sanitized output!');
  }

  console.log('Self-test passed! Zero leaks, sensitive data properly stripped.');
  return true;
}

// CLI entrypoint
if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  if (args.includes('--test')) {
    runSelfTest();
    process.exit(0);
  }

  const inputFile = args[0];
  const outputDir = args[1] || path.join(process.cwd(), 'tests', 'fixtures', 'hackerrank');

  if (!inputFile) {
    console.log('Usage: node --experimental-strip-types scripts/sanitize-fixtures.ts <input.har> [outputDir]');
    console.log('       node --experimental-strip-types scripts/sanitize-fixtures.ts --test');
    process.exit(1);
  }

  const content = fs.readFileSync(inputFile, 'utf-8');
  const har = parseHar(content);
  const fixtures = sanitizeHar(har, {
    inputPath: inputFile,
    outputDir,
  });

  fs.mkdirSync(outputDir, { recursive: true });
  for (let i = 0; i < fixtures.length; i++) {
    const fixture = fixtures[i];
    const url = new URL(fixture.request.url);
    const slug = path.basename(url.pathname) || `fixture-${i}`;
    const filename = `${fixture.request.method.toLowerCase()}-${slug}-${i}.json`;
    const dest = path.join(outputDir, filename);
    fs.writeFileSync(dest, JSON.stringify(fixture, null, 2), 'utf-8');
    console.log(`Wrote sanitized fixture: ${dest}`);
  }
  console.log(`Done! ${fixtures.length} fixtures sanitized and saved.`);
}
