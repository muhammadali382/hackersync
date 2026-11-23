/**
 * src/adapters/github/api.ts
 *
 * Typed GitHub REST API client using fetch and AbortSignal.
 * Strictly adheres to QUALITY.md §4.1, §4.3, §5 and ADR-0002 / ADR-0004:
 * - Uses fetch owned by adapter.
 * - Standard headers: Accept, X-GitHub-Api-Version, cache: 'no-store', AbortSignal.timeout(20000).
 * - Maps HTTP errors to ErrorCode taxonomy.
 * - Guarantees tokens and response bodies are never leaked in error objects.
 */

import { type Result, ok, err } from '../../shared/result.ts';
import { ErrorCode } from '../../shared/errors.ts';
import type { ClockPort } from '../../shared/ports.ts';
import { redactString } from '../../shared/logger.ts';

export interface GitHubError {
  code: ErrorCode;
  status?: number | undefined;
  retryAfterMs?: number | undefined;
  message: string;
  detail?: string | undefined;
}

export type TokenProvider = () => Promise<string | null> | string | null;

export interface GitHubClientOptions {
  fetch?: typeof globalThis.fetch | undefined;
  clock: ClockPort;
  tokenProvider: TokenProvider;
  baseUrl?: string | undefined;
}

export interface GitHubClient {
  request<T>(pathOrUrl: string, init?: RequestInit): Promise<Result<T, GitHubError>>;
  get<T>(pathOrUrl: string, init?: RequestInit): Promise<Result<T, GitHubError>>;
  post<T>(pathOrUrl: string, body?: unknown, init?: RequestInit): Promise<Result<T, GitHubError>>;
  patch<T>(pathOrUrl: string, body?: unknown, init?: RequestInit): Promise<Result<T, GitHubError>>;
  put<T>(pathOrUrl: string, body?: unknown, init?: RequestInit): Promise<Result<T, GitHubError>>;
}

const DEFAULT_BASE_URL = 'https://api.github.com';
const TIMEOUT_MS = 20000;

function parseRateLimit(
  res: Response,
  clock: ClockPort
): { isRateLimited: boolean; retryAfterMs?: number | undefined } {
  const retryAfterHeader = res.headers.get('retry-after');
  if (retryAfterHeader) {
    const seconds = parseInt(retryAfterHeader, 10);
    if (!isNaN(seconds)) {
      return { isRateLimited: true, retryAfterMs: Math.max(0, seconds * 1000) };
    }
    const parsedDate = Date.parse(retryAfterHeader);
    if (!isNaN(parsedDate)) {
      return { isRateLimited: true, retryAfterMs: Math.max(0, parsedDate - clock.now()) };
    }
  }

  const resetHeader = res.headers.get('x-ratelimit-reset');
  const remainingHeader = res.headers.get('x-ratelimit-remaining');

  if (resetHeader) {
    const resetEpochSeconds = parseInt(resetHeader, 10);
    if (!isNaN(resetEpochSeconds)) {
      const waitMs = Math.max(0, resetEpochSeconds * 1000 - clock.now());
      if (res.status === 429 || remainingHeader === '0') {
        return { isRateLimited: true, retryAfterMs: waitMs };
      }
      if (res.status === 403) {
        return { isRateLimited: true, retryAfterMs: waitMs };
      }
    }
  }

  if (res.status === 429) {
    return { isRateLimited: true, retryAfterMs: 60000 };
  }

  return { isRateLimited: false, retryAfterMs: undefined };
}

export function createGitHubClient(options: GitHubClientOptions): GitHubClient {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
  const clock = options.clock;
  const tokenProvider = options.tokenProvider;

  async function request<T>(
    pathOrUrl: string,
    init?: RequestInit
  ): Promise<Result<T, GitHubError>> {
    const url =
      pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')
        ? pathOrUrl
        : `${baseUrl}${pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`}`;

    let token: string | null;
    try {
      token = await tokenProvider();
    } catch {
      return err({
        code: ErrorCode.NEEDS_AUTH,
        message: 'GitHub authentication token could not be retrieved',
      });
    }

    const headers = new Headers(init?.headers);
    if (!headers.has('Accept')) {
      headers.set('Accept', 'application/vnd.github+json');
    }
    if (!headers.has('X-GitHub-Api-Version')) {
      headers.set('X-GitHub-Api-Version', '2022-11-28');
    }
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    const timeoutSignal = AbortSignal.timeout(TIMEOUT_MS);
    const combinedSignal = init?.signal
      ? AbortSignal.any([init.signal, timeoutSignal])
      : timeoutSignal;

    let res: Response;
    try {
      res = await fetchFn(url, {
        ...init,
        headers,
        cache: 'no-store',
        signal: combinedSignal,
      });
    } catch (networkError) {
      const rawMsg = networkError instanceof Error ? networkError.message : 'Network error';
      return err({
        code: ErrorCode.NETWORK,
        message: redactString(rawMsg),
      });
    }

    if (res.ok) {
      if (res.status === 204) {
        return ok(undefined as T);
      }
      try {
        const data = (await res.json()) as T;
        return ok(data);
      } catch {
        return ok(undefined as T);
      }
    }

    // Handle error responses without exposing raw bodies or credentials
    const status = res.status;
    const rateLimit = parseRateLimit(res, clock);

    if (status === 401) {
      return err({
        code: ErrorCode.NEEDS_AUTH,
        status,
        message: 'GitHub credentials missing, invalid, or revoked',
      });
    }

    if (rateLimit.isRateLimited) {
      return err({
        code: ErrorCode.RATE_LIMITED,
        status,
        retryAfterMs: rateLimit.retryAfterMs,
        message: 'GitHub API rate limit exceeded',
      });
    }

    if (status === 404) {
      return err({
        code: ErrorCode.REPO_MISSING,
        status,
        message: 'GitHub repository or resource not found',
      });
    }

    if (status === 409 || status === 422) {
      return err({
        code: ErrorCode.REF_CONFLICT,
        status,
        message: 'GitHub reference conflict or unprocessable update',
      });
    }

    if (status >= 500) {
      return err({
        code: ErrorCode.NETWORK,
        status,
        message: 'GitHub server error',
      });
    }

    return err({
      code: ErrorCode.UNKNOWN,
      status,
      message: `GitHub API request failed with status ${status}`,
    });
  }

  return {
    request,
    get<T>(pathOrUrl: string, init?: RequestInit) {
      return request<T>(pathOrUrl, { ...init, method: 'GET' });
    },
    post<T>(pathOrUrl: string, body?: unknown, init?: RequestInit) {
      return request<T>(pathOrUrl, {
        ...init,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(init?.headers ? Object.fromEntries(new Headers(init.headers)) : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    },
    patch<T>(pathOrUrl: string, body?: unknown, init?: RequestInit) {
      return request<T>(pathOrUrl, {
        ...init,
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(init?.headers ? Object.fromEntries(new Headers(init.headers)) : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    },
    put<T>(pathOrUrl: string, body?: unknown, init?: RequestInit) {
      return request<T>(pathOrUrl, {
        ...init,
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(init?.headers ? Object.fromEntries(new Headers(init.headers)) : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    },
  };
}
