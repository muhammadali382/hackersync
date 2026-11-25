import { describe, expect, it, vi } from 'vitest';
import { createGitHubClient } from '../../src/adapters/github/api.ts';
import { ErrorCode } from '../../src/shared/errors.ts';
import { createLogger } from '../../src/shared/logger.ts';
import type { LogEntry } from '../../src/shared/logger.ts';
import {
  EmptyBodySchema,
  UserResponseSchema,
  RepoResponseSchema,
} from '../../src/adapters/github/schemas.ts';

describe('src/adapters/github/api.ts (GitHub REST API Client)', () => {
  const FAKE_TOKEN = 'ghp_' + 'SUPER_SECRET_TOKEN_1234567890abcdef';
  const fixedClock = { now: () => 1700000000000 }; // ms: 1,700,000,000,000 -> seconds: 1,700,000,000

  it('sends mandatory headers (Accept, X-GitHub-Api-Version, cache: no-store, Bearer) on GET', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = url.toString();
      capturedInit = init;
      return new Response(JSON.stringify({ login: 'octocat', id: 1 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const client = createGitHubClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });

    const res = await client.get('/user', undefined, UserResponseSchema);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.login).toBe('octocat');
    expect(capturedUrl).toBe('https://api.github.com/user');

    const headers = new Headers(capturedInit?.headers);
    expect(headers.get('Accept')).toBe('application/vnd.github+json');
    expect(headers.get('X-GitHub-Api-Version')).toBe('2022-11-28');
    expect(headers.get('Authorization')).toBe(`Bearer ${FAKE_TOKEN}`);
    expect(capturedInit?.cache).toBe('no-store');
    expect(capturedInit?.signal).toBeDefined();
  });

  it('handles 204 No Content successfully returning undefined', async () => {
    const mockFetch = vi.fn(async () => new Response(null, { status: 204 }));

    const client = createGitHubClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });

    const res = await client.request(
      '/repos/octocat/hello/subscription',
      { method: 'DELETE' },
      EmptyBodySchema
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value).toBeUndefined();
    }
  });

  it('serializes JSON bodies correctly for POST, PATCH, PUT', async () => {
    const bodies: string[] = [];
    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(init?.body as string);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const client = createGitHubClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });

    await client.post('/test-post', { foo: 'bar' }, undefined, EmptyBodySchema);
    await client.patch('/test-patch', { patch: 1 }, undefined, EmptyBodySchema);
    await client.put('/test-put', { put: true }, undefined, EmptyBodySchema);

    expect(bodies[0]).toBe(JSON.stringify({ foo: 'bar' }));
    expect(bodies[1]).toBe(JSON.stringify({ patch: 1 }));
    expect(bodies[2]).toBe(JSON.stringify({ put: true }));
  });

  it('returns NEEDS_AUTH without calling fetch when token is null, empty, or expired (0.2)', async () => {
    const mockFetch = vi.fn(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 })
    );

    // Null token (e.g. unauthenticated or expired auth)
    const clientNull = createGitHubClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => null,
    });

    const resNull = await clientNull.get('/user', undefined, UserResponseSchema);
    expect(resNull.ok).toBe(false);
    if (!resNull.ok) {
      expect(resNull.error.code).toBe(ErrorCode.NEEDS_AUTH);
    }
    expect(mockFetch).not.toHaveBeenCalled();

    // Empty/whitespace string token
    const clientEmpty = createGitHubClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => '   ',
    });

    const resEmpty = await clientEmpty.get('/user', undefined, UserResponseSchema);
    expect(resEmpty.ok).toBe(false);
    if (!resEmpty.ok) {
      expect(resEmpty.error.code).toBe(ErrorCode.NEEDS_AUTH);
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('maps 401 to NEEDS_AUTH', async () => {
    const mockFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: 'Bad credentials' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })
    );

    const client = createGitHubClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });

    const res = await client.get('/user', undefined, UserResponseSchema);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe(ErrorCode.NEEDS_AUTH);
      expect(res.error.status).toBe(401);
    }
  });

  it('maps 403 with x-ratelimit-reset to RATE_LIMITED with correct retryAfterMs', async () => {
    // Current clock: 1,700,000,000 s. Reset header: 1,700,000,060 s (60s in future).
    const mockFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
          status: 403,
          headers: {
            'Content-Type': 'application/json',
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': '1700000060',
          },
        })
    );

    const client = createGitHubClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });

    const res = await client.get('/user', undefined, UserResponseSchema);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe(ErrorCode.RATE_LIMITED);
      expect(res.error.status).toBe(403);
      expect(res.error.retryAfterMs).toBe(60000);
    }
  });

  it('maps 429 with Retry-After to RATE_LIMITED with retryAfterMs', async () => {
    const mockFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: 'Too many requests' }), {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'retry-after': '45',
          },
        })
    );

    const client = createGitHubClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });

    const res = await client.get('/user', undefined, UserResponseSchema);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe(ErrorCode.RATE_LIMITED);
      expect(res.error.status).toBe(429);
      expect(res.error.retryAfterMs).toBe(45000);
    }
  });

  it('maps 403 with reset header and remaining "4999" to FORBIDDEN', async () => {
    const mockFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: 'Resource forbidden' }), {
          status: 403,
          headers: {
            'Content-Type': 'application/json',
            'x-ratelimit-remaining': '4999',
            'x-ratelimit-reset': '1700000060',
          },
        })
    );

    const client = createGitHubClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });

    const res = await client.get('/some-forbidden-resource', undefined, EmptyBodySchema);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe(ErrorCode.FORBIDDEN);
      expect(res.error.status).toBe(403);
    }
  });

  it('maps 403 with remaining "0" to RATE_LIMITED with wait from reset', async () => {
    const mockFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
          status: 403,
          headers: {
            'Content-Type': 'application/json',
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': '1700000060',
          },
        })
    );

    const client = createGitHubClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });

    const res = await client.get('/user', undefined, UserResponseSchema);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe(ErrorCode.RATE_LIMITED);
      expect(res.error.status).toBe(403);
      expect(res.error.retryAfterMs).toBe(60000);
    }
  });

  it('maps 403 with retry-after to RATE_LIMITED', async () => {
    const mockFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: 'Too many requests' }), {
          status: 403,
          headers: {
            'Content-Type': 'application/json',
            'retry-after': '30',
          },
        })
    );

    const client = createGitHubClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });

    const res = await client.get('/user', undefined, UserResponseSchema);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe(ErrorCode.RATE_LIMITED);
      expect(res.error.status).toBe(403);
      expect(res.error.retryAfterMs).toBe(30000);
    }
  });

  it('maps 403 without rate limit headers to FORBIDDEN', async () => {
    const mockFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: 'Resource forbidden' }), {
          status: 403,
        })
    );

    const client = createGitHubClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });

    const res = await client.get('/some-forbidden-resource', undefined, EmptyBodySchema);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe(ErrorCode.FORBIDDEN);
      expect(res.error.status).toBe(403);
    }
  });

  it('rejects foreign origin absolute URLs without calling fetch', async () => {
    const mockFetch = vi.fn(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 })
    );

    const client = createGitHubClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });

    const res = await client.get('https://evil.com/steal-token', undefined, EmptyBodySchema);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe(ErrorCode.UNKNOWN);
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('allows same-origin absolute URLs and attaches Bearer token', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = url.toString();
      capturedInit = init;
      return new Response(JSON.stringify({ login: 'octocat' }), { status: 200 });
    });

    const client = createGitHubClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });

    const res = await client.get('https://api.github.com/user', undefined, UserResponseSchema);
    expect(res.ok).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(capturedUrl).toBe('https://api.github.com/user');
    const headers = new Headers(capturedInit?.headers);
    expect(headers.get('Authorization')).toBe(`Bearer ${FAKE_TOKEN}`);
  });

  it('maps 404 to REPO_MISSING', async () => {
    const mockFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: 'Not Found' }), {
          status: 404,
        })
    );

    const client = createGitHubClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });

    const res = await client.get('/repos/octocat/nonexistent', undefined, EmptyBodySchema);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe(ErrorCode.REPO_MISSING);
      expect(res.error.status).toBe(404);
    }
  });

  it('maps 409 and 422 on PATCH/POST under /git/ to REF_CONFLICT', async () => {
    const mockFetch409 = vi.fn(async () => new Response('Conflict', { status: 409 }));
    const mockFetch422 = vi.fn(async () => new Response('Unprocessable', { status: 422 }));

    const client409 = createGitHubClient({
      fetch: mockFetch409 as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });
    const client422 = createGitHubClient({
      fetch: mockFetch422 as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });

    const res409 = await client409.patch(
      '/repos/octocat/repo/git/refs/heads/main',
      undefined,
      undefined,
      EmptyBodySchema
    );
    const res422 = await client422.patch(
      '/repos/octocat/repo/git/refs/heads/main',
      undefined,
      undefined,
      EmptyBodySchema
    );

    expect(res409.ok).toBe(false);
    if (!res409.ok) {
      expect(res409.error.code).toBe(ErrorCode.REF_CONFLICT);
      expect(res409.error.status).toBe(409);
    }

    expect(res422.ok).toBe(false);
    if (!res422.ok) {
      expect(res422.error.code).toBe(ErrorCode.REF_CONFLICT);
      expect(res422.error.status).toBe(422);
    }
  });

  it('maps 422 elsewhere to VALIDATION_FAILED and 409 elsewhere to UNKNOWN', async () => {
    const mockFetch422 = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: 'Repository creation failed.' }), { status: 422 })
    );
    const mockFetch409 = vi.fn(
      async () => new Response(JSON.stringify({ message: 'Conflict occurred' }), { status: 409 })
    );

    const client422 = createGitHubClient({
      fetch: mockFetch422 as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });
    const client409 = createGitHubClient({
      fetch: mockFetch409 as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });

    const res422 = await client422.post(
      '/user/repos',
      { name: 'existing-repo' },
      undefined,
      RepoResponseSchema
    );
    expect(res422.ok).toBe(false);
    if (!res422.ok) {
      expect(res422.error.code).toBe(ErrorCode.VALIDATION_FAILED);
      expect(res422.error.status).toBe(422);
    }

    const res409 = await client409.get('/user/orgs', undefined, EmptyBodySchema);
    expect(res409.ok).toBe(false);
    if (!res409.ok) {
      expect(res409.error.code).toBe(ErrorCode.UNKNOWN);
      expect(res409.error.status).toBe(409);
    }
  });

  it('validates 2xx responses with zod schema and extracts field paths only on mismatch', async () => {
    const mockFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            invalid_field: 'secret_leak_attempt_value',
            missing_login: 123,
          }),
          { status: 200 }
        )
    );

    const client = createGitHubClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });

    const { UserResponseSchema } = await import('../../src/adapters/github/schemas.ts');
    const res = await client.get('/user', undefined, UserResponseSchema);

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe(ErrorCode.ADAPTER_SCHEMA_MISMATCH);
      expect(res.error.detail).toContain('login');
      // Must NOT contain response body or secret values
      expect(res.error.message).not.toContain('secret_leak_attempt_value');
      expect(res.error.detail).not.toContain('secret_leak_attempt_value');
    }
  });

  it('maps unparseable 2xx JSON body to ADAPTER_SCHEMA_MISMATCH', async () => {
    const mockFetch = vi.fn(async () => new Response('not valid json', { status: 200 }));

    const client = createGitHubClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });

    const res = await client.get('/user', undefined, UserResponseSchema);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe(ErrorCode.ADAPTER_SCHEMA_MISMATCH);
      expect(res.error.status).toBe(200);
    }
  });

  it('maps 5xx and thrown network errors to NETWORK', async () => {
    const mockFetch500 = vi.fn(async () => new Response('Internal Server Error', { status: 500 }));
    const mockFetchNetwork = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });

    const client500 = createGitHubClient({
      fetch: mockFetch500 as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });
    const clientNetwork = createGitHubClient({
      fetch: mockFetchNetwork as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });

    const res500 = await client500.get('/user', undefined, UserResponseSchema);
    const resNetwork = await clientNetwork.get('/user', undefined, UserResponseSchema);

    expect(res500.ok).toBe(false);
    if (!res500.ok) {
      expect(res500.error.code).toBe(ErrorCode.NETWORK);
      expect(res500.error.status).toBe(500);
    }

    expect(resNetwork.ok).toBe(false);
    if (!resNetwork.ok) {
      expect(resNetwork.error.code).toBe(ErrorCode.NETWORK);
      expect(resNetwork.error.status).toBeUndefined();
    }
  });

  it('guarantees sensitive tokens fed through every error path never leak into error objects or logger', async () => {
    const errorStatuses = [401, 403, 404, 409, 422, 500, 502];
    const logEntries: LogEntry[] = [];
    const logger = createLogger({
      clock: fixedClock,
      sink: (entry) => logEntries.push(entry),
    });

    for (const status of errorStatuses) {
      const mockFetch = vi.fn(
        async () =>
          new Response(`Error response containing token: ${FAKE_TOKEN}`, {
            status,
            headers: { 'Content-Type': 'text/plain' },
          })
      );

      const client = createGitHubClient({
        fetch: mockFetch as unknown as typeof globalThis.fetch,
        clock: fixedClock,
        tokenProvider: () => FAKE_TOKEN,
      });

      const res = await client.get('/test', undefined, EmptyBodySchema);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        // Assert token is not in any error property
        const serialized = JSON.stringify(res.error);
        expect(serialized).not.toContain(FAKE_TOKEN);
        expect(res.error.message).not.toContain(FAKE_TOKEN);
        if (res.error.detail !== undefined) {
          expect(res.error.detail).not.toContain(FAKE_TOKEN);
        }

        // Feed error to logger to ensure downstream logging safety
        logger.error('API call failed', { error: res.error as unknown as Record<string, unknown> });
      }
    }

    // Also test thrown network error
    const mockThrow = vi.fn(async () => {
      throw new Error(`Connection reset with ${FAKE_TOKEN}`);
    });
    const clientThrow = createGitHubClient({
      fetch: mockThrow as unknown as typeof globalThis.fetch,
      clock: fixedClock,
      tokenProvider: () => FAKE_TOKEN,
    });
    const resThrow = await clientThrow.get('/test', undefined, EmptyBodySchema);
    expect(resThrow.ok).toBe(false);
    if (!resThrow.ok) {
      const serialized = JSON.stringify(resThrow.error);
      expect(serialized).not.toContain(FAKE_TOKEN);
      logger.error('Network threw', {
        error: resThrow.error as unknown as Record<string, unknown>,
      });
    }

    // Inspect all logger entries: FAKE_TOKEN must never appear anywhere in logged entries
    for (const entry of logEntries) {
      const entryStr = JSON.stringify(entry);
      expect(entryStr).not.toContain(FAKE_TOKEN);
    }
  });
});
