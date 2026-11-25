/**
 * src/adapters/hackerrank/client.ts
 *
 * Cookie-authenticated HackerRank REST & HTML-fallback client (P3-T2, Decision D29).
 * Follows QUALITY.md §2, §4.1, §4.5 and hackerrank-api-notes.md:
 * - Cookie credentials ('include'), cache: 'no-store', origin-locked to baseUrl.origin.
 * - Optional ephemeral x-csrf-token fallback header (never persisted, never logged).
 * - Concurrency 1 serialization with optional minIntervalMs rate spacing.
 * - 401 or login redirect -> NEEDS_HR_LOGIN; 429 / 403+Retry-After -> RATE_LIMITED; 5xx/network -> NETWORK.
 * - All responses parsed via strict Zod schemas (ADAPTER_SCHEMA_MISMATCH on drift).
 */

import '../../shared/zod-config.ts';
import type { z } from 'zod';
import { ErrorCode } from '../../shared/errors.ts';
import { redactString } from '../../shared/logger.ts';
import type { ClockPort } from '../../shared/ports.ts';
import { err, ok, type Result } from '../../shared/result.ts';
import {
  ChallengeRestResponseSchema,
  EmbeddedInitialStateSchema,
  SubmissionResponseSchema,
  SubmissionsListResponseSchema,
  parseHackerRankPayload,
  type ChallengeDetail,
  type HackerRankSubmissionModel,
  type SubmissionsListResponse,
} from './schema.ts';

export interface HackerRankClientError {
  code: ErrorCode;
  status?: number | undefined;
  retryAfterMs?: number | undefined;
  endpoint: string;
  message: string;
}

export type CsrfTokenProvider = () =>
  Promise<string | null | undefined> | string | null | undefined;

export interface HackerRankClientOptions {
  fetch?: typeof globalThis.fetch | undefined;
  clock: ClockPort;
  baseUrl?: string | undefined;
  csrfTokenProvider?: CsrfTokenProvider | undefined;
  /** Minimum gap between serialized requests (ms) for respectful crawling. */
  minIntervalMs?: number | undefined;
  /** Optional wait function for deterministic tests without timers. */
  wait?: ((ms: number) => Promise<void>) | undefined;
}

export interface SubmissionRef {
  contestSlug: string;
  slug: string;
  submissionId: number | string;
}

export interface HackerRankClient {
  requestJson<T>(
    pathOrUrl: string,
    init: RequestInit | undefined,
    schema: z.ZodType<T>
  ): Promise<Result<T, HackerRankClientError>>;
  getSubmission(
    ref: SubmissionRef
  ): Promise<Result<HackerRankSubmissionModel, HackerRankClientError>>;
  listChallengeSubmissions(params: {
    contestSlug: string;
    slug: string;
    offset?: number | undefined;
    limit?: number | undefined;
  }): Promise<Result<SubmissionsListResponse, HackerRankClientError>>;
  listGlobalSubmissions(params?: {
    offset?: number | undefined;
    limit?: number | undefined;
  }): Promise<Result<SubmissionsListResponse, HackerRankClientError>>;
  getChallengeRest(
    contestSlug: string,
    slug: string
  ): Promise<Result<ChallengeDetail, HackerRankClientError>>;
  getChallengeHtml(
    contestSlug: string,
    slug: string
  ): Promise<Result<ChallengeDetail, HackerRankClientError>>;
  getChallenge(
    contestSlug: string,
    slug: string
  ): Promise<Result<ChallengeDetail, HackerRankClientError>>;
}

const DEFAULT_BASE_URL = 'https://www.hackerrank.com';
const TIMEOUT_MS = 20_000;
const LOGIN_PATH_REGEX = /(?:^|\/)(?:auth\/login|login|users\/sign_in|access-denied)(?:$|[/?#])/i;

function isLoginUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl, DEFAULT_BASE_URL);
    return LOGIN_PATH_REGEX.test(parsed.pathname);
  } catch {
    return LOGIN_PATH_REGEX.test(rawUrl);
  }
}

function parseRetryAfterMs(res: Response, clock: ClockPort): number | undefined {
  const header = res.headers.get('retry-after');
  if (!header) return undefined;
  const seconds = parseInt(header, 10);
  if (!Number.isNaN(seconds)) {
    return Math.max(0, seconds) * 1000;
  }
  const dateMs = Date.parse(header);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - clock.now());
  }
  return undefined;
}

function safeEndpointLabel(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    return `${u.pathname}${u.search}`;
  } catch {
    return redactString(urlStr);
  }
}

/**
 * Extracts and validates the ChallengeDetail object from a HackerRank HTML document.
 * Matches `<script>` tags strictly by decoded/encoded payload content (`"community"` + `"challenges"`),
 * never by positional script index (hackerrank-api-notes.md §3, Decision D29).
 */
export function extractChallengeDetailFromHtml(
  html: string,
  contestSlug: string,
  slug: string
): Result<ChallengeDetail, HackerRankClientError> {
  const endpoint =
    contestSlug === 'master'
      ? `/challenges/${encodeURIComponent(slug)}/problem`
      : `/contests/${encodeURIComponent(contestSlug)}/challenges/${encodeURIComponent(slug)}/problem`;

  const scriptRegex = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;

  while ((match = scriptRegex.exec(html)) !== null) {
    const rawContent = match[1]?.trim() ?? '';
    if (!rawContent) continue;

    const looksEncoded =
      rawContent.includes('%22community%22') && rawContent.includes('%22challenges%22');
    const looksRawJson = rawContent.includes('"community"') && rawContent.includes('"challenges"');

    if (!looksEncoded && !looksRawJson) {
      continue;
    }

    let decoded = rawContent;
    if (looksEncoded) {
      try {
        decoded = decodeURIComponent(rawContent);
      } catch {
        continue;
      }
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(decoded);
    } catch {
      continue;
    }

    const validated = parseHackerRankPayload(endpoint, EmbeddedInitialStateSchema, parsedJson);
    if (!validated.ok) {
      return err({
        code: ErrorCode.ADAPTER_SCHEMA_MISMATCH,
        endpoint,
        message: validated.error.message,
      });
    }

    const key = `${contestSlug}/${slug}`;
    const entry = validated.value.community.challenges.challenge[key];
    if (!entry) {
      return err({
        code: ErrorCode.ADAPTER_SCHEMA_MISMATCH,
        endpoint,
        message: `HackerRank schema mismatch on ${endpoint}: missing challenge key in community.challenges.challenge`,
      });
    }

    return ok(entry.detail);
  }

  return err({
    code: ErrorCode.ADAPTER_SCHEMA_MISMATCH,
    endpoint,
    message: `HackerRank schema mismatch on ${endpoint}: embedded initial-state script not found`,
  });
}

export function createHackerRankClient(options: HackerRankClientOptions): HackerRankClient {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const clock = options.clock;
  const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
  const csrfTokenProvider = options.csrfTokenProvider;
  const minIntervalMs = options.minIntervalMs ?? 0;
  const waitFn = options.wait ?? (async (_ms: number) => Promise.resolve());

  let tailChain: Promise<unknown> = Promise.resolve();
  let lastRequestAtMs = -Infinity;

  function enqueueSerialized<T>(task: () => Promise<T>): Promise<T> {
    const run = tailChain.then(async () => {
      if (minIntervalMs > 0 && Number.isFinite(lastRequestAtMs)) {
        const elapsed = clock.now() - lastRequestAtMs;
        if (elapsed < minIntervalMs) {
          await waitFn(minIntervalMs - elapsed);
        }
      }
      lastRequestAtMs = clock.now();
      return task();
    });
    tailChain = run.catch(() => undefined);
    return run;
  }

  function resolveOriginLockedUrl(pathOrUrl: string): Result<string, HackerRankClientError> {
    let baseOrigin: string;
    try {
      baseOrigin = new URL(baseUrl).origin;
    } catch {
      return err({
        code: ErrorCode.UNKNOWN,
        endpoint: '<invalid-base>',
        message: 'Invalid HackerRank base URL configured',
      });
    }

    if (pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')) {
      try {
        const parsed = new URL(pathOrUrl);
        if (parsed.origin !== baseOrigin) {
          return err({
            code: ErrorCode.UNKNOWN,
            endpoint: parsed.pathname,
            message: 'Refusing HackerRank request to foreign origin',
          });
        }
        return ok(pathOrUrl);
      } catch {
        return err({
          code: ErrorCode.UNKNOWN,
          endpoint: '<invalid-url>',
          message: 'Invalid HackerRank request URL',
        });
      }
    }

    return ok(`${baseUrl}${pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`}`);
  }

  async function rawFetch(
    pathOrUrl: string,
    acceptHeader: string,
    init?: RequestInit
  ): Promise<Result<{ response: Response; endpoint: string }, HackerRankClientError>> {
    const urlRes = resolveOriginLockedUrl(pathOrUrl);
    if (!urlRes.ok) return urlRes;

    const finalUrl = urlRes.value;
    const endpoint = safeEndpointLabel(finalUrl);

    return enqueueSerialized(async () => {
      let csrfToken: string | null | undefined;
      if (csrfTokenProvider) {
        try {
          csrfToken = await csrfTokenProvider();
        } catch {
          csrfToken = undefined;
        }
      }

      const callerHeaders: Record<string, string> = {};
      if (init?.headers && typeof init.headers === 'object' && !Array.isArray(init.headers)) {
        Object.assign(callerHeaders, init.headers as Record<string, string>);
      }

      const headers: Record<string, string> = {
        Accept: acceptHeader,
        ...callerHeaders,
        ...(csrfToken && csrfToken.trim().length > 0 ? { 'x-csrf-token': csrfToken } : {}),
      };

      const signal = init?.signal ?? AbortSignal.timeout(TIMEOUT_MS);

      let res: Response;
      try {
        res = await fetchFn(finalUrl, {
          ...init,
          method: init?.method ?? 'GET',
          credentials: 'include',
          cache: 'no-store',
          headers,
          signal,
        });
      } catch (caught) {
        const detail = redactString(caught instanceof Error ? caught.message : String(caught));
        if (csrfToken) {
          // Ensure ephemeral CSRF token is never reflected if caught error includes URL/headers text
          return err({
            code: ErrorCode.NETWORK,
            endpoint,
            message: `HackerRank network error on ${endpoint}: ${detail.split(csrfToken).join('[REDACTED]')}`,
          });
        }
        return err({
          code: ErrorCode.NETWORK,
          endpoint,
          message: `HackerRank network error on ${endpoint}: ${detail}`,
        });
      }

      if (res.status === 401) {
        return err({
          code: ErrorCode.NEEDS_HR_LOGIN,
          status: 401,
          endpoint,
          message: `HackerRank session missing or expired (401 on ${endpoint})`,
        });
      }

      const location = res.headers.get('location');
      if (
        (res.status >= 300 && res.status < 400 && isLoginUrl(location ?? undefined)) ||
        (res.redirected && isLoginUrl(res.url))
      ) {
        return err({
          code: ErrorCode.NEEDS_HR_LOGIN,
          status: res.status,
          endpoint,
          message: `HackerRank session redirected to login (${endpoint})`,
        });
      }

      if (res.status === 429) {
        const retryAfterMs = parseRetryAfterMs(res, clock) ?? 60_000;
        return err({
          code: ErrorCode.RATE_LIMITED,
          status: 429,
          retryAfterMs,
          endpoint,
          message: `HackerRank rate limited (429 on ${endpoint})`,
        });
      }

      if (res.status === 403) {
        const retryAfterMs = parseRetryAfterMs(res, clock);
        if (retryAfterMs !== undefined) {
          return err({
            code: ErrorCode.RATE_LIMITED,
            status: 403,
            retryAfterMs,
            endpoint,
            message: `HackerRank rate limited (403 with Retry-After on ${endpoint})`,
          });
        }
        return err({
          code: ErrorCode.FORBIDDEN,
          status: 403,
          endpoint,
          message: `HackerRank access forbidden (403 on ${endpoint})`,
        });
      }

      if (res.status >= 500) {
        return err({
          code: ErrorCode.NETWORK,
          status: res.status,
          endpoint,
          message: `HackerRank server error (${res.status} on ${endpoint})`,
        });
      }

      if (!res.ok) {
        return err({
          code: ErrorCode.UNKNOWN,
          status: res.status,
          endpoint,
          message: `HackerRank HTTP ${res.status} on ${endpoint}`,
        });
      }

      return ok({ response: res, endpoint });
    });
  }

  async function requestJson<T>(
    pathOrUrl: string,
    init: RequestInit | undefined,
    schema: z.ZodType<T>
  ): Promise<Result<T, HackerRankClientError>> {
    const fetchRes = await rawFetch(pathOrUrl, 'application/json', init);
    if (!fetchRes.ok) return fetchRes;

    const { response, endpoint } = fetchRes.value;
    let rawJson: unknown;
    try {
      rawJson = await response.json();
    } catch {
      if (isLoginUrl(response.url)) {
        return err({
          code: ErrorCode.NEEDS_HR_LOGIN,
          status: response.status,
          endpoint,
          message: `HackerRank returned login page instead of JSON on ${endpoint}`,
        });
      }
      return err({
        code: ErrorCode.ADAPTER_SCHEMA_MISMATCH,
        status: response.status,
        endpoint,
        message: `HackerRank returned non-JSON response on ${endpoint}`,
      });
    }

    const parsed = parseHackerRankPayload(endpoint, schema, rawJson);
    if (!parsed.ok) {
      return err({
        code: ErrorCode.ADAPTER_SCHEMA_MISMATCH,
        status: response.status,
        endpoint,
        message: parsed.error.message,
      });
    }

    return ok(parsed.value);
  }

  async function getSubmission(
    ref: SubmissionRef
  ): Promise<Result<HackerRankSubmissionModel, HackerRankClientError>> {
    const path = `/rest/contests/${encodeURIComponent(ref.contestSlug)}/challenges/${encodeURIComponent(ref.slug)}/submissions/${encodeURIComponent(String(ref.submissionId))}`;
    const res = await requestJson(path, undefined, SubmissionResponseSchema);
    if (!res.ok) return res;
    return ok(res.value.model);
  }

  async function listChallengeSubmissions(params: {
    contestSlug: string;
    slug: string;
    offset?: number | undefined;
    limit?: number | undefined;
  }): Promise<Result<SubmissionsListResponse, HackerRankClientError>> {
    const offset = params.offset ?? 0;
    const limit = params.limit ?? 10;
    const path = `/rest/contests/${encodeURIComponent(params.contestSlug)}/challenges/${encodeURIComponent(params.slug)}/submissions/?offset=${offset}&limit=${limit}`;
    return requestJson(path, undefined, SubmissionsListResponseSchema);
  }

  async function listGlobalSubmissions(
    params: { offset?: number | undefined; limit?: number | undefined } = {}
  ): Promise<Result<SubmissionsListResponse, HackerRankClientError>> {
    const offset = params.offset ?? 0;
    const limit = params.limit ?? 10;
    const path = `/rest/contests/master/submissions?offset=${offset}&limit=${limit}`;
    return requestJson(path, undefined, SubmissionsListResponseSchema);
  }

  async function getChallengeRest(
    contestSlug: string,
    slug: string
  ): Promise<Result<ChallengeDetail, HackerRankClientError>> {
    const path = `/rest/contests/${encodeURIComponent(contestSlug)}/challenges/${encodeURIComponent(slug)}/`;
    const res = await requestJson(path, undefined, ChallengeRestResponseSchema);
    if (!res.ok) return res;
    return ok(res.value.model);
  }

  async function getChallengeHtml(
    contestSlug: string,
    slug: string
  ): Promise<Result<ChallengeDetail, HackerRankClientError>> {
    const path =
      contestSlug === 'master'
        ? `/challenges/${encodeURIComponent(slug)}/problem`
        : `/contests/${encodeURIComponent(contestSlug)}/challenges/${encodeURIComponent(slug)}/problem`;

    const fetchRes = await rawFetch(path, 'text/html,application/xhtml+xml');
    if (!fetchRes.ok) return fetchRes;

    const html = await fetchRes.value.response.text();
    if (isLoginUrl(fetchRes.value.response.url)) {
      return err({
        code: ErrorCode.NEEDS_HR_LOGIN,
        status: fetchRes.value.response.status,
        endpoint: fetchRes.value.endpoint,
        message: `HackerRank redirected challenge page to login (${fetchRes.value.endpoint})`,
      });
    }

    return extractChallengeDetailFromHtml(html, contestSlug, slug);
  }

  async function getChallenge(
    contestSlug: string,
    slug: string
  ): Promise<Result<ChallengeDetail, HackerRankClientError>> {
    const restRes = await getChallengeRest(contestSlug, slug);
    if (restRes.ok) return restRes;

    const canFallback =
      restRes.error.status === 404 ||
      restRes.error.status === 410 ||
      restRes.error.code === ErrorCode.ADAPTER_SCHEMA_MISMATCH ||
      restRes.error.code === ErrorCode.FORBIDDEN;

    if (!canFallback) {
      return restRes;
    }

    return getChallengeHtml(contestSlug, slug);
  }

  return {
    requestJson,
    getSubmission,
    listChallengeSubmissions,
    listGlobalSubmissions,
    getChallengeRest,
    getChallengeHtml,
    getChallenge,
  };
}
