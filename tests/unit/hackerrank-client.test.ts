import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ErrorCode } from '../../src/shared/errors.ts';
import { FakeClock } from '../fakes/FakeClock.ts';
import {
  createHackerRankClient,
  extractChallengeDetailFromHtml,
} from '../../src/adapters/hackerrank/client.ts';

function loadFixtureBody(filename: string): unknown {
  const fullPath = path.resolve(process.cwd(), 'tests/fixtures/hackerrank', filename);
  const raw = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as {
    response: { body: unknown };
  };
  return raw.response.body;
}

function makeJsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
  extra: { redirected?: boolean; url?: string } = {}
): Response {
  const res = new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
  if (extra.redirected !== undefined) {
    Object.defineProperty(res, 'redirected', { value: extra.redirected });
  }
  if (extra.url !== undefined) {
    Object.defineProperty(res, 'url', { value: extra.url });
  }
  return res;
}

describe('HackerRank HTTP Client (P3-T2, Decision D29)', () => {
  it('sends credentials: include, cache: no-store, and omits x-csrf-token when none is provided', async () => {
    const clock = new FakeClock(1700000000000);
    const acceptedBody = loadFixtureBody('submission-accepted.json');
    const mockFetch = vi.fn(async () => makeJsonResponse(200, acceptedBody));

    const client = createHackerRankClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock,
    });

    const res = await client.getSubmission({
      contestSlug: 'master',
      slug: 'py-hello-world',
      submissionId: 486422465,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.id).toBe(486422465);
      expect(res.value.status).toBe('Accepted');
    }

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [reqUrl, reqInit] = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(reqUrl).toBe(
      'https://www.hackerrank.com/rest/contests/master/challenges/py-hello-world/submissions/486422465'
    );
    expect(reqInit.credentials).toBe('include');
    expect(reqInit.cache).toBe('no-store');
    const headers = reqInit.headers as Record<string, string>;
    expect(headers['x-csrf-token']).toBeUndefined();
  });

  it('attaches ephemeral x-csrf-token when csrfTokenProvider returns one, without leaking it in errors', async () => {
    const clock = new FakeClock(1700000000000);
    const secretCsrf = 'ephemeral_csrf_' + 'abc123xyz';
    const mockFetch = vi.fn(async () => makeJsonResponse(500, { error: 'boom' }));

    const client = createHackerRankClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock,
      csrfTokenProvider: () => secretCsrf,
    });

    const res = await client.getSubmission({
      contestSlug: 'master',
      slug: 'py-hello-world',
      submissionId: 1,
    });

    const [, reqInit] = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
    const headers = reqInit.headers as Record<string, string>;
    expect(headers['x-csrf-token']).toBe(secretCsrf);

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe(ErrorCode.NETWORK);
      expect(JSON.stringify(res.error)).not.toContain(secretCsrf);
    }
  });

  it('maps 401 responses and redirects to /login to NEEDS_HR_LOGIN', async () => {
    const clock = new FakeClock(1700000000000);
    const fetch401 = vi.fn(async () => makeJsonResponse(401, { message: 'Unauthorized' }));

    const client401 = createHackerRankClient({
      fetch: fetch401 as unknown as typeof globalThis.fetch,
      clock,
    });

    const r1 = await client401.listGlobalSubmissions({ offset: 0, limit: 10 });
    expect(r1.ok).toBe(false);
    if (!r1.ok) {
      expect(r1.error.code).toBe(ErrorCode.NEEDS_HR_LOGIN);
    }

    const fetchRedirect = vi.fn(async () =>
      makeJsonResponse(
        200,
        {},
        {},
        { redirected: true, url: 'https://www.hackerrank.com/auth/login?next=/dashboard' }
      )
    );
    const clientRedirect = createHackerRankClient({
      fetch: fetchRedirect as unknown as typeof globalThis.fetch,
      clock,
    });

    const r2 = await clientRedirect.listChallengeSubmissions({
      contestSlug: 'master',
      slug: 'py-hello-world',
    });
    expect(r2.ok).toBe(false);
    if (!r2.ok) {
      expect(r2.error.code).toBe(ErrorCode.NEEDS_HR_LOGIN);
    }

    const fetch302 = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://www.hackerrank.com/login' },
        })
    );
    const client302 = createHackerRankClient({
      fetch: fetch302 as unknown as typeof globalThis.fetch,
      clock,
    });
    const r3 = await client302.listGlobalSubmissions();
    expect(r3.ok).toBe(false);
    if (!r3.ok) {
      expect(r3.error.code).toBe(ErrorCode.NEEDS_HR_LOGIN);
    }
  });

  it('maps 429 and 403+retry-after to RATE_LIMITED with retryAfterMs, and 403 without retry-after to FORBIDDEN', async () => {
    const clock = new FakeClock(1700000000000);

    const fetch429Seconds = vi.fn(async () =>
      makeJsonResponse(429, { message: 'Too many requests' }, { 'retry-after': '12' })
    );
    const c1 = createHackerRankClient({
      fetch: fetch429Seconds as unknown as typeof globalThis.fetch,
      clock,
    });
    const res1 = await c1.listGlobalSubmissions();
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.error.code).toBe(ErrorCode.RATE_LIMITED);
      expect(res1.error.retryAfterMs).toBe(12000);
    }

    const futureDate = new Date(1700000030000).toUTCString();
    const fetch403Retry = vi.fn(async () =>
      makeJsonResponse(403, { message: 'Slow down' }, { 'retry-after': futureDate })
    );
    const c2 = createHackerRankClient({
      fetch: fetch403Retry as unknown as typeof globalThis.fetch,
      clock,
    });
    const res2 = await c2.listGlobalSubmissions();
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.error.code).toBe(ErrorCode.RATE_LIMITED);
      expect(res2.error.retryAfterMs).toBe(30000);
    }

    const fetch403Forbidden = vi.fn(async () => makeJsonResponse(403, { message: 'Forbidden' }));
    const c3 = createHackerRankClient({
      fetch: fetch403Forbidden as unknown as typeof globalThis.fetch,
      clock,
    });
    const res3 = await c3.listGlobalSubmissions();
    expect(res3.ok).toBe(false);
    if (!res3.ok) {
      expect(res3.error.code).toBe(ErrorCode.FORBIDDEN);
    }
  });

  it('maps network throws and 5xx to NETWORK cleanly', async () => {
    const clock = new FakeClock(1700000000000);
    const fetchThrow = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const c = createHackerRankClient({
      fetch: fetchThrow as unknown as typeof globalThis.fetch,
      clock,
    });
    const res = await c.listGlobalSubmissions();
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe(ErrorCode.NETWORK);
    }
  });

  it('rejects requests to foreign origins without calling fetch', async () => {
    const clock = new FakeClock(1700000000000);
    const mockFetch = vi.fn();
    const client = createHackerRankClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock,
    });

    const res = await client.requestJson(
      'https://evil.example.com/rest/contests/master/submissions',
      undefined,
      await import('../../src/adapters/hackerrank/schema.ts').then(
        (m) => m.SubmissionsListResponseSchema
      )
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe(ErrorCode.UNKNOWN);
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('validates listChallengeSubmissions and listGlobalSubmissions against sanitized fixtures', async () => {
    const clock = new FakeClock(1700000000000);
    const listBody = loadFixtureBody('submissions-list.json');
    const globalBody = loadFixtureBody('submissions-global-list.json');

    const mockFetch = vi.fn(async (url: string) => {
      if (url.includes('/challenges/')) {
        return makeJsonResponse(200, listBody);
      }
      return makeJsonResponse(200, globalBody);
    });

    const client = createHackerRankClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock,
    });

    const listRes = await client.listChallengeSubmissions({
      contestSlug: 'master',
      slug: 'py-hello-world',
      offset: 0,
      limit: 10,
    });
    expect(listRes.ok).toBe(true);
    if (listRes.ok) {
      expect(listRes.value.models).toHaveLength(3);
    }

    const globalRes = await client.listGlobalSubmissions({ offset: 0, limit: 10 });
    expect(globalRes.ok).toBe(true);
    if (globalRes.ok) {
      expect(globalRes.value.total).toBe(5);
    }
  });

  describe('Challenge details retrieval (D29: REST primary, HTML initial state fallback)', () => {
    it('uses REST GET /rest/contests/{contest}/challenges/{slug}/ as primary source without hitting HTML', async () => {
      const clock = new FakeClock(1700000000000);
      const restBody = loadFixtureBody('challenge-details-rest.json');
      const mockFetch = vi.fn(async () => makeJsonResponse(200, restBody));

      const client = createHackerRankClient({
        fetch: mockFetch as unknown as typeof globalThis.fetch,
        clock,
      });

      const res = await client.getChallenge('master', 'py-if-else');
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.slug).toBe('py-if-else');
        expect(res.value.difficulty_name).toBe('Easy');
      }
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect((mockFetch.mock.calls[0] as unknown as [string])[0]).toBe(
        'https://www.hackerrank.com/rest/contests/master/challenges/py-if-else/'
      );
    });

    it('falls back to HTML embedded initial state when REST returns 404 or ADAPTER_SCHEMA_MISMATCH', async () => {
      const clock = new FakeClock(1700000000000);
      const htmlDetail = loadFixtureBody('challenge-details.json');
      const encodedPayload = encodeURIComponent(
        JSON.stringify({
          community: {
            challenges: {
              challenge: {
                'master/cpp-hello-world': {
                  detail: htmlDetail,
                },
              },
            },
          },
        })
      );
      const sampleHtml = [
        '<html><head>',
        '<script>window.noise1 = true;</script>',
        '<script>window.noise2 = "unrelated";</script>',
        `<script type="application/json">${encodedPayload}</script>`,
        '<script>window.trailing = 1;</script>',
        '</head></html>',
      ].join('');

      const mockFetch = vi.fn(async (url: string) => {
        if (url.includes('/rest/')) {
          return makeJsonResponse(404, { message: 'Not found' });
        }
        return new Response(sampleHtml, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      });

      const client = createHackerRankClient({
        fetch: mockFetch as unknown as typeof globalThis.fetch,
        clock,
      });

      const res = await client.getChallenge('master', 'cpp-hello-world');
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.slug).toBe('cpp-hello-world');
        expect(res.value.name).toBe('Say "Hello, World!" With C++');
      }
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect((mockFetch.mock.calls[1] as unknown as [string])[0]).toBe(
        'https://www.hackerrank.com/challenges/cpp-hello-world/problem'
      );
    });

    it('matches embedded script strictly by content regardless of script tag index (notes §3)', () => {
      const htmlDetail = loadFixtureBody('challenge-details.json');
      const payload = JSON.stringify({
        community: {
          challenges: {
            challenge: {
              'master/cpp-hello-world': {
                detail: htmlDetail,
              },
            },
          },
        },
      });
      const encoded = encodeURIComponent(payload);

      // Case 1: script at index 1 (shifted from index 9)
      const htmlFirst = `<html><script>${encoded}</script></html>`;
      const r1 = extractChallengeDetailFromHtml(htmlFirst, 'master', 'cpp-hello-world');
      expect(r1.ok).toBe(true);

      // Case 2: script at index 14 (preceded by unrelated scripts)
      const noise = '<script>console.log("x");</script>'.repeat(13);
      const htmlLater = `<html>${noise}<script>${encoded}</script></html>`;
      const r2 = extractChallengeDetailFromHtml(htmlLater, 'master', 'cpp-hello-world');
      expect(r2.ok).toBe(true);

      // Case 3: raw JSON (non-URI-encoded) inside script tag
      const htmlRawJson = `<html><script id="initialState">${payload}</script></html>`;
      const r3 = extractChallengeDetailFromHtml(htmlRawJson, 'master', 'cpp-hello-world');
      expect(r3.ok).toBe(true);

      // Case 4: missing challenge key -> ADAPTER_SCHEMA_MISMATCH
      const rMissing = extractChallengeDetailFromHtml(
        '<html><script>const x = 1;</script></html>',
        'master',
        'cpp-hello-world'
      );
      expect(rMissing.ok).toBe(false);
      if (!rMissing.ok) {
        expect(rMissing.error.code).toBe(ErrorCode.ADAPTER_SCHEMA_MISMATCH);
      }
    });

    it('does NOT fall back to HTML when REST returns NEEDS_HR_LOGIN (401) or RATE_LIMITED (429)', async () => {
      const clock = new FakeClock(1700000000000);
      const mockFetch = vi.fn(async () => makeJsonResponse(401, { message: 'Login required' }));

      const client = createHackerRankClient({
        fetch: mockFetch as unknown as typeof globalThis.fetch,
        clock,
      });

      const res = await client.getChallenge('master', 'py-if-else');
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe(ErrorCode.NEEDS_HR_LOGIN);
      }
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });

  it('serializes requests (concurrency 1) and honors injected minIntervalMs wait hook (QUALITY §4.5)', async () => {
    let nowMs = 1000;
    const clock = { now: () => nowMs };
    const sleeps: number[] = [];
    const acceptedBody = loadFixtureBody('submission-accepted.json');

    let inFlight = 0;
    let maxInFlight = 0;
    const mockFetch = vi.fn(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const res = makeJsonResponse(200, acceptedBody);
      inFlight--;
      return res;
    });

    const client = createHackerRankClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock,
      minIntervalMs: 250,
      wait: async (ms) => {
        sleeps.push(ms);
        nowMs += ms;
      },
    });

    await Promise.all([
      client.getSubmission({ contestSlug: 'master', slug: 'py-hello-world', submissionId: 1 }),
      client.getSubmission({ contestSlug: 'master', slug: 'py-hello-world', submissionId: 2 }),
      client.getSubmission({ contestSlug: 'master', slug: 'py-hello-world', submissionId: 3 }),
    ]);

    expect(maxInFlight).toBe(1);
    expect(sleeps).toEqual([250, 250]);
  });
});
