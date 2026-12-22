/**
 * src/adapters/github/api.ts
 *
 * Typed GitHub REST API client using fetch and AbortSignal.
 * - Accepts absolute URLs only if their origin matches baseUrl.origin.
 * - Standard headers: Accept, X-GitHub-Api-Version, cache: 'no-store', AbortSignal.timeout(20000).
 * - Maps HTTP errors to ErrorCode taxonomy (RATE_LIMITED vs FORBIDDEN vs REF_CONFLICT vs VALIDATION_FAILED).
 * - Validates response JSON with Zod schemas; schema errors report field paths only.
 * - Guarantees tokens and response bodies are never leaked in error objects.
 */

import '../../shared/zod-config.ts';
import type { z } from 'zod';
import { type Result, ok, err } from '../../shared/result.ts';
import { ErrorCode } from '../../shared/errors.ts';
import type { ClockPort } from '../../shared/ports.ts';
import { redactString } from '../../shared/logger.ts';
import { RepositoryValidationErrorSchema } from './schemas.ts';

export interface GitHubError {
  code: ErrorCode;
  status?: number | undefined;
  retryAfterMs?: number | undefined;
  message: string;
  detail?: string | undefined;
}

export type TokenProvider = () => Promise<string | null> | string | null;

export interface GitHubClientOptions {
  onRateLimit?: (delay: number) => void;
  fetch?: typeof globalThis.fetch | undefined;
  clock: ClockPort;
  tokenProvider: TokenProvider;
  baseUrl?: string | undefined;
}

export interface GitHubClient {
  request<T>(
    pathOrUrl: string,
    init: RequestInit | undefined,
    schema: z.ZodType<T>
  ): Promise<Result<T, GitHubError>>;
  get<T>(
    pathOrUrl: string,
    init: RequestInit | undefined,
    schema: z.ZodType<T>
  ): Promise<Result<T, GitHubError>>;
  post<T>(
    pathOrUrl: string,
    body: unknown,
    init: RequestInit | undefined,
    schema: z.ZodType<T>
  ): Promise<Result<T, GitHubError>>;
  patch<T>(
    pathOrUrl: string,
    body: unknown,
    init: RequestInit | undefined,
    schema: z.ZodType<T>
  ): Promise<Result<T, GitHubError>>;
  put<T>(
    pathOrUrl: string,
    body: unknown,
    init: RequestInit | undefined,
    schema: z.ZodType<T>
  ): Promise<Result<T, GitHubError>>;
}

const DEFAULT_BASE_URL = 'https://api.github.com';
const TIMEOUT_MS = 20000;

function parseRateLimit(
  res: Response,
  clock: ClockPort
): { isRateLimited: boolean; retryAfterMs?: number | undefined } {
  const retryAfterHeader = res.headers.get('retry-after');
  let retryAfterSeconds: number | null = null;
  if (retryAfterHeader) {
    const seconds = parseInt(retryAfterHeader, 10);
    if (!isNaN(seconds)) {
      retryAfterSeconds = Math.max(0, seconds);
    } else {
      const parsedDate = Date.parse(retryAfterHeader);
      if (!isNaN(parsedDate)) {
        retryAfterSeconds = Math.max(0, Math.round((parsedDate - clock.now()) / 1000));
      }
    }
  }

  const resetHeader = res.headers.get('x-ratelimit-reset');
  let resetWaitMs: number | undefined;
  if (resetHeader) {
    const resetEpochSeconds = parseInt(resetHeader, 10);
    if (!isNaN(resetEpochSeconds)) {
      resetWaitMs = Math.max(0, resetEpochSeconds * 1000 - clock.now());
    }
  }

  const remainingHeader = res.headers.get('x-ratelimit-remaining');

  // Rule: RATE_LIMITED only if status 429, or status 403 AND (retry-after present OR x-ratelimit-remaining === "0").
  if (res.status === 429) {
    const waitMs =
      retryAfterSeconds !== null
        ? retryAfterSeconds * 1000
        : resetWaitMs !== undefined
          ? resetWaitMs
          : 60000;
    return { isRateLimited: true, retryAfterMs: waitMs };
  }

  if (res.status === 403) {
    if (retryAfterSeconds !== null) {
      return { isRateLimited: true, retryAfterMs: retryAfterSeconds * 1000 };
    }
    if (remainingHeader === '0') {
      return { isRateLimited: true, retryAfterMs: resetWaitMs ?? 60000 };
    }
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
    init: RequestInit | undefined,
    schema: z.ZodType<T>
  ): Promise<Result<T, GitHubError>> {
    let finalUrl: string;
    let baseOrigin: string;
    try {
      baseOrigin = new URL(baseUrl).origin;
    } catch {
      return err({
        code: ErrorCode.UNKNOWN,
        message: 'Invalid base URL configured',
      });
    }

    if (pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')) {
      try {
        const parsedUrl = new URL(pathOrUrl);
        if (parsedUrl.origin !== baseOrigin) {
          return err({
            code: ErrorCode.UNKNOWN,
            message: 'Refusing request to foreign origin',
          });
        }
        finalUrl = pathOrUrl;
      } catch {
        return err({
          code: ErrorCode.UNKNOWN,
          message: 'Invalid request URL',
        });
      }
    } else {
      finalUrl = `${baseUrl}${pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`}`;
    }

    let token: string | null;
    try {
      token = await tokenProvider();
    } catch {
      return err({
        code: ErrorCode.NEEDS_AUTH,
        message: 'GitHub authentication token could not be retrieved',
      });
    }

    if (!token || token.trim() === '') {
      return err({
        code: ErrorCode.NEEDS_AUTH,
        message: 'GitHub authentication token is missing or expired',
      });
    }

    const headers = new Headers(init?.headers);
    if (!headers.has('Accept')) {
      headers.set('Accept', 'application/vnd.github+json');
    }
    if (!headers.has('X-GitHub-Api-Version')) {
      headers.set('X-GitHub-Api-Version', '2022-11-28');
    }
    headers.set('Authorization', `Bearer ${token}`);

    const timeoutSignal = AbortSignal.timeout(TIMEOUT_MS);
    const combinedSignal = init?.signal
      ? AbortSignal.any([init.signal, timeoutSignal])
      : timeoutSignal;

    let res: Response;
    try {
      res = await fetchFn(finalUrl, {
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
        const parsedEmpty = schema.safeParse(undefined);
        if (!parsedEmpty.success) {
          const fieldPaths = parsedEmpty.error.issues
            .map((issue) => (issue.path.length > 0 ? issue.path.join('.') : 'root'))
            .join(', ');
          return err({
            code: ErrorCode.ADAPTER_SCHEMA_MISMATCH,
            status: res.status,
            message: `GitHub response failed schema validation at: ${fieldPaths}`,
            detail: fieldPaths,
          });
        }
        return ok(parsedEmpty.data);
      }
      let rawData: unknown;
      try {
        rawData = await res.json();
      } catch {
        return err({
          code: ErrorCode.ADAPTER_SCHEMA_MISMATCH,
          status: res.status,
          message: 'GitHub response is not valid JSON',
          detail: 'json.syntax_error',
        });
      }

      const parsed = schema.safeParse(rawData);
      if (!parsed.success) {
        const fieldPaths = parsed.error.issues
          .map((issue) => (issue.path.length > 0 ? issue.path.join('.') : 'root'))
          .join(', ');
        return err({
          code: ErrorCode.ADAPTER_SCHEMA_MISMATCH,
          status: res.status,
          message: `GitHub response failed schema validation at: ${fieldPaths}`,
          detail: fieldPaths,
        });
      }
      return ok(parsed.data);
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
      options.onRateLimit?.(rateLimit.retryAfterMs ?? 60000);
      return err({
        code: ErrorCode.RATE_LIMITED,
        status,
        retryAfterMs: rateLimit.retryAfterMs,
        message: 'GitHub API rate limit exceeded',
      });
    }

    if (status === 403) {
      return err({
        code: ErrorCode.FORBIDDEN,
        status,
        message: 'GitHub resource access forbidden',
      });
    }

    if (status === 404) {
      return err({
        code: ErrorCode.REPO_MISSING,
        status,
        message: 'GitHub repository or resource not found',
      });
    }

    const method = (init?.method || 'GET').toUpperCase();
    const urlObj = new URL(finalUrl);
    const isGitPath = urlObj.pathname.includes('/git/');
    const isGitPatchOrPost = isGitPath && (method === 'PATCH' || method === 'POST');

    if (status === 409 || status === 422) {
      if (isGitPatchOrPost) {
        return err({
          code: ErrorCode.REF_CONFLICT,
          status,
          message: 'GitHub reference conflict or unprocessable update',
        });
      }
      if (status === 422) {
        let message = 'GitHub validation failed for request';
        if (method === 'POST' && urlObj.pathname === '/user/repos') {
          const details = RepositoryValidationErrorSchema.safeParse(
            await res.json().catch(() => null)
          );
          const nameIssue = details.success
            ? details.data.errors?.find((issue) => issue.field === 'name')
            : undefined;
          if (
            nameIssue?.code === 'already_exists' ||
            /already exists|already taken/i.test(nameIssue?.message ?? '')
          ) {
            message =
              'A repository with that name already exists. Select it above or use a different name.';
          } else if (nameIssue) {
            message = 'GitHub rejected the repository name. Enter a different name and try again.';
          } else {
            message =
              'GitHub rejected the repository creation request. Check the name and try again.';
          }
        }
        return err({ code: ErrorCode.VALIDATION_FAILED, status, message });
      }
      return err({
        code: ErrorCode.UNKNOWN,
        status,
        message: `GitHub API request failed with status ${status}`,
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
    get<T>(pathOrUrl: string, init: RequestInit | undefined, schema: z.ZodType<T>) {
      return request<T>(pathOrUrl, { ...init, method: 'GET' }, schema);
    },
    post<T>(pathOrUrl: string, body: unknown, init: RequestInit | undefined, schema: z.ZodType<T>) {
      return request<T>(
        pathOrUrl,
        {
          ...init,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(init?.headers ? Object.fromEntries(new Headers(init.headers)) : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        },
        schema
      );
    },
    patch<T>(
      pathOrUrl: string,
      body: unknown,
      init: RequestInit | undefined,
      schema: z.ZodType<T>
    ) {
      return request<T>(
        pathOrUrl,
        {
          ...init,
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            ...(init?.headers ? Object.fromEntries(new Headers(init.headers)) : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        },
        schema
      );
    },
    put<T>(pathOrUrl: string, body: unknown, init: RequestInit | undefined, schema: z.ZodType<T>) {
      return request<T>(
        pathOrUrl,
        {
          ...init,
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            ...(init?.headers ? Object.fromEntries(new Headers(init.headers)) : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        },
        schema
      );
    },
  };
}
