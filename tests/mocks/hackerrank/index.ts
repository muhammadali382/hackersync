/**
 * tests/mocks/hackerrank/index.ts
 *
 * In-memory Mock HackerRank Server for unit, integration, bulk-import, and e2e tests (P3-T8).
 * Implements fetch routing and stateful simulation for:
 * - POST /rest/contests/:contest/challenges/:slug/submissions
 * - GET  /rest/contests/:contest/challenges/:slug/submissions/:id
 * - GET  /rest/contests/:contest/challenges/:slug/submissions/ (with offset & limit)
 * - GET  /rest/contests/master/submissions (global history with offset & limit)
 * - GET  /rest/contests/:contest/challenges/:slug/ (REST challenge details)
 * - GET  /challenges/:slug/problem & /contests/:contest/challenges/:slug/problem (HTML initial state)
 *
 * Zero real tokens/cookies/PII; zero external dependencies.
 */

import type {
  ChallengeDetail,
  HackerRankSubmissionModel,
  HackerRankTrack,
  SubmissionListItem,
} from '../../../src/adapters/hackerrank/schema.ts';

export type MockVerdictName =
  | 'Processing'
  | 'Accepted'
  | 'Wrong Answer'
  | 'Compilation error'
  | 'Terminated due to timeout'
  | 'Runtime Error';

export interface MockSubmissionRecord {
  model: HackerRankSubmissionModel;
  verdictSequence: MockVerdictName[];
  pollStep: number;
  createdAtEpochSeconds: number;
}

export interface MockChallengeRecord {
  detail: ChallengeDetail;
  restReturns404: boolean;
  htmlScriptIndex: number;
}

export interface MockHackerRankState {
  loggedIn: boolean;
  loginFailureMode: '401' | 'redirect';
  challenges: Map<string, MockChallengeRecord>;
  submissions: Map<number, MockSubmissionRecord>;
  nextSubmissionId: number;
}

export interface MockHackerRankInject {
  setLoggedIn(loggedIn: boolean, mode?: '401' | 'redirect'): void;
  seedChallenge(
    detail: Partial<ChallengeDetail> & { slug: string; name: string },
    options?: { restReturns404?: boolean; htmlScriptIndex?: number }
  ): void;
  setHtmlOnlyChallenge(slug: string, contestSlug?: string): void;
  seedBulkSubmissions(
    count: number,
    options?: { startId?: number; contestId?: number; status?: MockVerdictName }
  ): void;
  scriptNextVerdict(verdicts: MockVerdictName[]): void;
  failNext(status: number, headers?: Record<string, string>, body?: unknown): void;
  failRoute(
    pattern: RegExp | string,
    status: number,
    body?: unknown,
    headers?: Record<string, string>
  ): void;
  throwNextNetworkError(message?: string): void;
  setRateLimit(retryAfterSeconds: number, remainingBlockedCalls?: number): void;
}

export interface MockHackerRank {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  state: MockHackerRankState;
  inject: MockHackerRankInject;
}

function makeTrack(
  id: number,
  name: string,
  slug: string,
  trackId: number,
  trackName: string,
  trackSlug: string
): HackerRankTrack {
  return {
    id,
    name,
    slug,
    track_id: trackId,
    track_name: trackName,
    track_slug: trackSlug,
    domain_score: 5,
  };
}

function defaultChallengeDetail(params: {
  id: number;
  slug: string;
  name: string;
  contestSlug?: string;
  difficulty?: string;
  track: HackerRankTrack;
  languages: string[];
}): ChallengeDetail {
  return {
    id: params.id,
    slug: params.slug,
    name: params.name,
    contest_slug: params.contestSlug ?? 'master',
    company: null,
    company_id: null,
    custom: false,
    is_custom: false,
    difficulty: 0.9,
    difficulty_name: params.difficulty ?? 'Easy',
    track: params.track,
    body_html: `<p>Neutral problem statement for ${params.slug}.</p>`,
    problem_statement: `Neutral markdown statement for ${params.slug}.`,
    input_format: 'Standard input',
    output_format: 'Standard output',
    constraints: 'Standard constraints',
    languages: params.languages,
    preview: `Practice problem ${params.name}`,
    kind: 'code',
  };
}

function applyVerdictToModel(
  base: HackerRankSubmissionModel,
  verdict: MockVerdictName
): HackerRankSubmissionModel {
  if (verdict === 'Processing') {
    return {
      ...base,
      status: 'Processing',
      status_code: 3,
      solved: 0,
      score: '0.0',
      compile_status: null,
      compile_message: null,
    };
  }
  if (verdict === 'Accepted') {
    return {
      ...base,
      status: 'Accepted',
      status_code: 2,
      solved: 1,
      score: '1.0',
      compile_status: 0,
      compile_message: '',
      testcase_status: [1, 1],
      testcase_message: ['Success', 'Success'],
    };
  }
  if (verdict === 'Compilation error') {
    return {
      ...base,
      status: 'Compilation error',
      status_code: 2,
      solved: 0,
      score: '0.0',
      compile_status: 1,
      compile_message: 'Solution.cpp: error: expected semicolon',
      testcase_status: [],
      testcase_message: [],
    };
  }
  return {
    ...base,
    status: verdict,
    status_code: 1,
    solved: 0,
    score: '0.0',
    compile_status: 0,
    compile_message: '',
    testcase_status: [0],
    testcase_message: [verdict],
  };
}

function makeResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
  extra: { redirected?: boolean; url?: string } = {}
): Response {
  const isString = typeof body === 'string';
  const payload = body === undefined ? '' : isString ? body : JSON.stringify(body);
  const contentType = isString ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8';
  const res = new Response(payload, {
    status,
    headers: { 'content-type': contentType, ...headers },
  });
  if (extra.redirected !== undefined) {
    Object.defineProperty(res, 'redirected', { value: extra.redirected });
  }
  if (extra.url !== undefined) {
    Object.defineProperty(res, 'url', { value: extra.url });
  }
  return res;
}

export function createMockHackerRank(
  options: { clock?: { now: () => number } } = {}
): MockHackerRank {
  const clock = options.clock ?? { now: () => Date.now() };

  const pyTrack = makeTrack(73, 'Introduction', 'py-introduction', 12, 'Python', 'python');
  const cppTrack = makeTrack(77, 'Introduction', 'cpp-introduction', 13, 'C++', 'cpp');

  const initialChallenges = new Map<string, MockChallengeRecord>([
    [
      'master/py-hello-world',
      {
        detail: defaultChallengeDetail({
          id: 7876,
          slug: 'py-hello-world',
          name: 'Say "Hello, World!" With Python',
          track: pyTrack,
          languages: ['pypy3', 'python3'],
        }),
        restReturns404: false,
        htmlScriptIndex: 8,
      },
    ],
    [
      'master/py-if-else',
      {
        detail: defaultChallengeDetail({
          id: 22447,
          slug: 'py-if-else',
          name: 'Python If-Else',
          track: pyTrack,
          languages: ['pypy3', 'python3'],
        }),
        restReturns404: false,
        htmlScriptIndex: 8,
      },
    ],
    [
      'master/cpp-hello-world',
      {
        detail: defaultChallengeDetail({
          id: 8038,
          slug: 'cpp-hello-world',
          name: 'Say "Hello, World!" With C++',
          track: cppTrack,
          languages: ['cpp', 'cpp14', 'cpp20'],
        }),
        restReturns404: false,
        htmlScriptIndex: 9,
      },
    ],
  ]);

  const state: MockHackerRankState = {
    loggedIn: true,
    loginFailureMode: '401',
    challenges: initialChallenges,
    submissions: new Map(),
    nextSubmissionId: 500_000_001,
  };

  let queuedVerdictScript: MockVerdictName[] | null = null;
  let nextNetworkErrorMessage: string | null = null;
  let nextFailOnce: { status: number; headers: Record<string, string>; body: unknown } | null =
    null;
  let rateLimitCallsRemaining = 0;
  let rateLimitRetrySeconds = 10;
  const routeOverrides: Array<{
    pattern: RegExp | string;
    status: number;
    body: unknown;
    headers: Record<string, string>;
  }> = [];

  const inject: MockHackerRankInject = {
    setLoggedIn(loggedIn: boolean, mode: '401' | 'redirect' = '401'): void {
      state.loggedIn = loggedIn;
      state.loginFailureMode = mode;
    },
    seedChallenge(detail, opts = {}): void {
      const contest = detail.contest_slug ?? 'master';
      const full: ChallengeDetail = {
        ...defaultChallengeDetail({
          id: detail.id ?? 9000 + state.challenges.size,
          slug: detail.slug,
          name: detail.name,
          contestSlug: contest,
          track: pyTrack,
          languages: detail.languages ?? ['pypy3', 'python3', 'cpp20'],
        }),
        ...detail,
      };
      state.challenges.set(`${contest}/${full.slug}`, {
        detail: full,
        restReturns404: opts.restReturns404 ?? false,
        htmlScriptIndex: opts.htmlScriptIndex ?? 8,
      });
    },
    setHtmlOnlyChallenge(slug: string, contestSlug = 'master'): void {
      const key = `${contestSlug}/${slug}`;
      const existing = state.challenges.get(key);
      if (existing) {
        existing.restReturns404 = true;
      } else {
        inject.seedChallenge(
          { slug, name: slug, contest_slug: contestSlug },
          { restReturns404: true }
        );
      }
    },
    seedBulkSubmissions(count: number, opts = {}): void {
      const startId = opts.startId ?? 600_000_000;
      const baseEpochSec = Math.floor(clock.now() / 1000) - count * 10;
      const slugs = ['py-hello-world', 'py-if-else', 'cpp-hello-world'];

      for (let i = 0; i < count; i++) {
        const id = startId + i;
        const slug = slugs[i % slugs.length]!;
        const chal = state.challenges.get(`master/${slug}`)?.detail;
        const epochSec = baseEpochSec + i * 10;
        const status: MockVerdictName = opts.status ?? 'Accepted';

        const baseModel: HackerRankSubmissionModel = {
          id,
          contest_id: opts.contestId ?? 1,
          challenge_id: chal?.id ?? 7876,
          language: slug.startsWith('cpp') ? 'cpp20' : 'pypy3',
          kind: 'code',
          status,
          status_code: status === 'Accepted' ? 2 : 1,
          solved: status === 'Accepted' ? 1 : 0,
          score: status === 'Accepted' ? '1.0' : '0.0',
          display_score: status === 'Accepted' ? '10.0' : '0.0',
          code: `# Neutral seeded solution ${id}\nprint("ok")\n`,
          compile_status: 0,
          compile_message: '',
          testcase_status: [status === 'Accepted' ? 1 : 0],
          testcase_message: [status === 'Accepted' ? 'Success' : status],
          name: chal?.name ?? slug,
          slug,
          challenge_slug: slug,
          contest_slug: 'master',
          company: null,
          custom: false,
          is_custom: false,
          track: chal?.track ?? pyTrack,
          created_at: new Date(epochSec * 1000).toISOString(),
          created_at_epoch: String(epochSec),
        };

        state.submissions.set(id, {
          model: applyVerdictToModel(baseModel, status),
          verdictSequence: [status],
          pollStep: 0,
          createdAtEpochSeconds: epochSec,
        });
      }
    },
    scriptNextVerdict(verdicts: MockVerdictName[]): void {
      queuedVerdictScript = verdicts.length > 0 ? [...verdicts] : ['Accepted'];
    },
    failNext(
      status: number,
      headers: Record<string, string> = {},
      body: unknown = { message: 'Injected failure' }
    ): void {
      nextFailOnce = { status, headers, body };
    },
    failRoute(
      pattern: RegExp | string,
      status: number,
      body: unknown = { message: 'Route failure' },
      headers: Record<string, string> = {}
    ): void {
      routeOverrides.push({ pattern, status, body, headers });
    },
    throwNextNetworkError(message = 'Simulated network failure'): void {
      nextNetworkErrorMessage = message;
    },
    setRateLimit(retryAfterSeconds: number, remainingBlockedCalls = 1): void {
      rateLimitRetrySeconds = retryAfterSeconds;
      rateLimitCallsRemaining = remainingBlockedCalls;
    },
  };

  function toListItem(rec: MockSubmissionRecord): SubmissionListItem {
    return {
      id: rec.model.id,
      challenge_id: rec.model.challenge_id,
      contest_id: rec.model.contest_id,
      status: rec.model.status,
      kind: rec.model.kind,
      created_at: rec.createdAtEpochSeconds,
      language: rec.model.language,
      in_contest_bounds: true,
      status_code: rec.model.status_code,
      score: String(rec.model.score),
      challenge: {
        name: rec.model.name,
        slug: rec.model.slug,
      },
      inserttime: rec.createdAtEpochSeconds + 1,
      contest_slug: rec.model.contest_slug,
      company: rec.model.company,
      custom: rec.model.custom,
      is_custom: rec.model.is_custom,
    };
  }

  async function mockFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    if (nextNetworkErrorMessage !== null) {
      const msg = nextNetworkErrorMessage;
      nextNetworkErrorMessage = null;
      throw new TypeError(msg);
    }

    const rawUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const parsedUrl = new URL(rawUrl);
    const pathname = parsedUrl.pathname;
    const method = (init?.method ?? 'GET').toUpperCase();

    if (nextFailOnce !== null) {
      const fail = nextFailOnce;
      nextFailOnce = null;
      return makeResponse(fail.status, fail.body, fail.headers);
    }

    if (rateLimitCallsRemaining > 0) {
      rateLimitCallsRemaining--;
      return makeResponse(
        429,
        { message: 'Too many requests' },
        { 'retry-after': String(rateLimitRetrySeconds) }
      );
    }

    for (const override of routeOverrides) {
      const matched =
        typeof override.pattern === 'string'
          ? pathname.includes(override.pattern)
          : override.pattern.test(pathname);
      if (matched) {
        return makeResponse(override.status, override.body, override.headers);
      }
    }

    if (!state.loggedIn) {
      if (state.loginFailureMode === 'redirect') {
        return makeResponse(
          200,
          '<html><body>Login page</body></html>',
          {},
          { redirected: true, url: 'https://www.hackerrank.com/auth/login' }
        );
      }
      return makeResponse(401, { message: 'Unauthorized' });
    }

    // 1. POST /rest/contests/:contest/challenges/:slug/submissions
    const postMatch = pathname.match(
      /^\/rest\/contests\/([^/]+)\/challenges\/([^/]+)\/submissions\/?$/
    );
    if (method === 'POST' && postMatch && postMatch[1] && postMatch[2]) {
      const contestSlug = decodeURIComponent(postMatch[1]);
      const slug = decodeURIComponent(postMatch[2]);
      const bodyRaw =
        typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      const code = typeof bodyRaw['code'] === 'string' ? bodyRaw['code'] : '';
      const language = typeof bodyRaw['language'] === 'string' ? bodyRaw['language'] : 'pypy3';

      const id = state.nextSubmissionId++;
      const nowMs = clock.now();
      const epochSec = Math.floor(nowMs / 1000);
      const chal = state.challenges.get(`${contestSlug}/${slug}`)?.detail;
      const isPractice = contestSlug === 'master';

      const sequence = queuedVerdictScript ?? ['Processing', 'Accepted'];
      queuedVerdictScript = null;
      const firstVerdict = sequence[0] ?? 'Processing';

      const baseModel: HackerRankSubmissionModel = {
        id,
        contest_id: isPractice ? 1 : 9999,
        challenge_id: chal?.id ?? 8000,
        language,
        kind: 'code',
        status: firstVerdict,
        status_code: 3,
        solved: 0,
        score: '0.0',
        display_score: '0.0',
        code,
        compile_status: null,
        compile_message: null,
        testcase_status: [],
        testcase_message: [],
        name: chal?.name ?? slug,
        slug,
        challenge_slug: slug,
        contest_slug: contestSlug,
        company: isPractice ? null : { id: 1, name: 'Mock Assessment Corp' },
        custom: !isPractice,
        is_custom: !isPractice,
        track: chal?.track ?? pyTrack,
        created_at: new Date(nowMs).toISOString(),
        created_at_epoch: String(epochSec),
      };

      const initialModel = applyVerdictToModel(baseModel, firstVerdict);
      state.submissions.set(id, {
        model: initialModel,
        verdictSequence: sequence,
        pollStep: 0,
        createdAtEpochSeconds: epochSec,
      });

      return makeResponse(200, { model: initialModel, status: true });
    }

    // 2. GET /rest/contests/:contest/challenges/:slug/submissions/:id
    const getSubMatch = pathname.match(
      /^\/rest\/contests\/([^/]+)\/challenges\/([^/]+)\/submissions\/(\d+)\/?$/
    );
    if (method === 'GET' && getSubMatch && getSubMatch[3]) {
      const subId = Number(getSubMatch[3]);
      const rec = state.submissions.get(subId);
      if (!rec) {
        return makeResponse(404, { message: 'Submission not found' });
      }
      if (rec.pollStep + 1 < rec.verdictSequence.length) {
        rec.pollStep++;
        const nextVerdict = rec.verdictSequence[rec.pollStep] ?? rec.model.status;
        rec.model = applyVerdictToModel(rec.model, nextVerdict as MockVerdictName);
      }
      return makeResponse(200, { model: rec.model });
    }

    // 3. GET /rest/contests/:contest/challenges/:slug/submissions/
    const listChalMatch = pathname.match(
      /^\/rest\/contests\/([^/]+)\/challenges\/([^/]+)\/submissions\/?$/
    );
    if (method === 'GET' && listChalMatch && listChalMatch[1] && listChalMatch[2]) {
      const contestSlug = decodeURIComponent(listChalMatch[1]);
      const slug = decodeURIComponent(listChalMatch[2]);
      const offset = Number(parsedUrl.searchParams.get('offset') ?? '0');
      const limit = Number(parsedUrl.searchParams.get('limit') ?? '10');

      const matching = Array.from(state.submissions.values())
        .filter((s) => s.model.contest_slug === contestSlug && s.model.slug === slug)
        .sort((a, b) => b.model.id - a.model.id);

      const slice = matching.slice(offset, offset + limit).map(toListItem);
      return makeResponse(200, { models: slice, total: matching.length });
    }

    // 4. GET /rest/contests/master/submissions
    if (method === 'GET' && pathname === '/rest/contests/master/submissions') {
      const offset = Number(parsedUrl.searchParams.get('offset') ?? '0');
      const limit = Number(parsedUrl.searchParams.get('limit') ?? '10');

      const matching = Array.from(state.submissions.values())
        .filter((s) => s.model.contest_slug === 'master')
        .sort((a, b) => b.model.id - a.model.id);

      const slice = matching.slice(offset, offset + limit).map(toListItem);
      return makeResponse(200, { models: slice, total: matching.length });
    }

    // 5. GET /rest/contests/:contest/challenges/:slug/
    const restChalMatch = pathname.match(/^\/rest\/contests\/([^/]+)\/challenges\/([^/]+)\/?$/);
    if (method === 'GET' && restChalMatch && restChalMatch[1] && restChalMatch[2]) {
      const contestSlug = decodeURIComponent(restChalMatch[1]);
      const slug = decodeURIComponent(restChalMatch[2]);
      const rec = state.challenges.get(`${contestSlug}/${slug}`);
      if (!rec || rec.restReturns404) {
        return makeResponse(404, { message: 'Challenge REST endpoint unavailable' });
      }
      return makeResponse(200, { status: true, model: rec.detail });
    }

    // 6. GET /challenges/:slug/problem or /contests/:contest/challenges/:slug/problem
    const htmlPracticeMatch = pathname.match(/^\/challenges\/([^/]+)\/problem\/?$/);
    const htmlContestMatch = pathname.match(
      /^\/contests\/([^/]+)\/challenges\/([^/]+)\/problem\/?$/
    );
    if (method === 'GET' && (htmlPracticeMatch || htmlContestMatch)) {
      const contestSlug = htmlContestMatch?.[1]
        ? decodeURIComponent(htmlContestMatch[1])
        : 'master';
      const slug = decodeURIComponent((htmlPracticeMatch?.[1] ?? htmlContestMatch?.[2])!);
      const rec = state.challenges.get(`${contestSlug}/${slug}`);
      if (!rec) {
        return makeResponse(404, '<html><body>Not Found</body></html>');
      }

      const initialState = encodeURIComponent(
        JSON.stringify({
          community: {
            challenges: {
              challenge: {
                [`${contestSlug}/${slug}`]: { detail: rec.detail },
              },
            },
          },
        })
      );
      const dummyScripts = '<script>window.__noop = 1;</script>'.repeat(
        Math.max(0, rec.htmlScriptIndex - 1)
      );
      const html = `<!doctype html><html><head>${dummyScripts}<script>${initialState}</script></head><body></body></html>`;
      return makeResponse(200, html);
    }

    return makeResponse(404, { message: `Unhandled mock HackerRank route: ${method} ${pathname}` });
  }

  return {
    fetch: mockFetch,
    state,
    inject,
  };
}
