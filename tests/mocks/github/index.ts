/**
 * tests/mocks/github/index.ts
 *
 * In-memory Mock GitHub Server for unit/contract/integration tests.
 * Implements fetch routing for:
 * - Device Flow OAuth (POST github.com/login/device/code, POST github.com/login/oauth/access_token)
 * - User and Repo APIs (GET /user, GET/POST /user/repos, GET /repos/{o}/{r})
 * - Git Data REST API (git/ref, git/commits, git/trees)
 * - Contents API (GET/PUT contents/{path})
 *
 * Every mock behavior cites spike evidence or is marked UNVERIFIED.
 * Built with Node.js standard libraries only (no external dependencies).
 */

import { Buffer } from 'node:buffer';

export interface MockGitHubState {
  users: Map<string, MockUser>;
  repos: Map<string, MockRepo>; // key: "owner/repo"
  deviceCodes: Map<string, MockDeviceCode>;
  tokens: Map<string, MockToken>;
  emptyRepoRefStatus: 404 | 409;
}

export interface MockUser {
  login: string;
  id: number;
  name: string;
}

export interface MockRepo {
  owner: string;
  name: string;
  private: boolean;
  defaultBranch: string;
  canPush: boolean;
  branches: Map<string, string>; // branch name -> commitSha
  commits: Map<string, MockCommit>; // commitSha -> MockCommit
  trees: Map<string, Map<string, string>>; // treeSha -> Map<path, content>
  files: Map<string, string>; // path -> content (working tree / contents API)
}

export interface MockCommit {
  sha: string;
  message: string;
  treeSha: string;
  parentSha?: string | undefined;
  author: { name: string; email: string; date: string };
}

export interface MockDeviceCode {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresAt: number;
  interval: number;
  scope: string;
  pollCount: number;
  status: 'pending' | 'slow_down' | 'expired' | 'denied' | 'success';
}

export interface MockToken {
  token: string;
  tokenType: string;
  scope: string;
  login: string;
  expiresAt?: number;
}

export interface MockGitHubInject {
  failNext(status: number, headers?: Record<string, string>, body?: unknown): void;
  failRoute(
    pattern: RegExp | string,
    status: number,
    headers?: Record<string, string>,
    body?: unknown
  ): void;
  throwNextNetworkError(message?: string): void;
  conflictOnNthRefUpdate(n: number): void;
  setRateLimit(remaining: number, resetTimeSeconds: number, retryAfterSeconds?: number): void;
  scriptPoll(responses: Array<'pending' | 'slow_down' | 'expired' | 'denied' | 'success'>): void;
  setEmptyRepo(owner: string, repo: string, status?: 404 | 409): void;
}

export interface MockGitHub {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  state: MockGitHubState;
  inject: MockGitHubInject;
}

/**
 * Creates a deterministic SHA-like hash from a string.
 */
function deterministicSha(prefix: string, content: string): string {
  let hash = 0;
  for (let i = 0; i < content.length; i++) {
    hash = (hash * 31 + content.charCodeAt(i)) >>> 0;
  }
  const hex = hash.toString(16).padStart(8, '0');
  return `${prefix}${hex.repeat(5).slice(0, 40 - prefix.length)}`;
}

export function createMockGitHub(options: { clock?: { now: () => number } } = {}): MockGitHub {
  const clock = options.clock || { now: () => Date.now() };

  // Initial Mock State
  const defaultUser: MockUser = {
    login: 'octocat',
    id: 583231,
    name: 'The Octocat',
  };

  const defaultTokenStr = 'gho_' + 'mock_default_token_secret_for_tests';

  const state: MockGitHubState = {
    users: new Map([[defaultUser.login, defaultUser]]),
    repos: new Map(),
    deviceCodes: new Map(),
    tokens: new Map([
      [
        defaultTokenStr,
        {
          token: defaultTokenStr,
          tokenType: 'bearer',
          scope: 'repo',
          login: defaultUser.login,
        },
      ],
    ]),
    emptyRepoRefStatus: 404, // Default per spike observations
  };

  // Fault Injection State
  let nextFailure: { status: number; headers: Record<string, string>; body: unknown } | null = null;
  const routeFailures = new Map<
    string | RegExp,
    { status: number; headers: Record<string, string>; body: unknown }
  >();
  let nextNetworkError: string | null = null;
  let refUpdateCount = 0;
  let conflictOnRefUpdateN: number | null = null;
  let rateLimitHeaders: Record<string, string> | null = null;
  const pollScriptQueue: Array<'pending' | 'slow_down' | 'expired' | 'denied' | 'success'> = [];

  const inject: MockGitHubInject = {
    failNext(status, headers = {}, body = { message: 'Injected Error' }) {
      nextFailure = { status, headers, body };
    },
    failRoute(pattern, status, headers = {}, body = { message: 'Injected Route Error' }) {
      routeFailures.set(pattern, { status, headers, body });
    },
    throwNextNetworkError(message = 'Network request failed (offline / timeout)') {
      nextNetworkError = message;
    },
    conflictOnNthRefUpdate(n: number) {
      refUpdateCount = 0;
      conflictOnRefUpdateN = n;
    },
    setRateLimit(remaining, resetTimeSeconds, retryAfterSeconds) {
      rateLimitHeaders = {
        'x-ratelimit-limit': '5000',
        'x-ratelimit-remaining': String(remaining),
        'x-ratelimit-reset': String(resetTimeSeconds),
      };
      if (retryAfterSeconds !== undefined) {
        rateLimitHeaders['retry-after'] = String(retryAfterSeconds);
      }
    },
    scriptPoll(responses) {
      pollScriptQueue.push(...responses);
    },
    setEmptyRepo(owner: string, repo: string, status: 404 | 409 = 404) {
      state.emptyRepoRefStatus = status;
      state.repos.set(`${owner}/${repo}`, {
        owner,
        name: repo,
        private: true,
        defaultBranch: 'main',
        canPush: true,
        branches: new Map(),
        commits: new Map(),
        trees: new Map(),
        files: new Map(),
      });
    },
  };

  // Helper response builder
  function jsonResponse(
    data: unknown,
    status = 200,
    extraHeaders: Record<string, string> = {}
  ): Response {
    const headers = new Headers({
      'Content-Type': 'application/json',
      ...rateLimitHeaders,
      ...extraHeaders,
    });
    return new Response(JSON.stringify(data), { status, headers });
  }

  function getAuthToken(reqHeaders: Headers): MockToken | null {
    const auth = reqHeaders.get('Authorization') || reqHeaders.get('authorization');
    if (!auth || !auth.startsWith('Bearer ')) {
      return null;
    }
    const tokenStr = auth.slice('Bearer '.length).trim();
    if (!tokenStr) {
      return null;
    }
    return (
      state.tokens.get(tokenStr) || {
        token: tokenStr,
        tokenType: 'bearer',
        scope: 'repo',
        login: defaultUser.login,
      }
    );
  }

  // Fetch implementation
  const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (nextNetworkError) {
      const msg = nextNetworkError;
      nextNetworkError = null;
      throw new TypeError(msg);
    }

    if (nextFailure) {
      const fail = nextFailure;
      nextFailure = null;
      return jsonResponse(fail.body, fail.status, fail.headers);
    }

    const urlStr =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(urlStr, 'https://api.github.com');
    const method = (init?.method || 'GET').toUpperCase();
    const reqHeaders = new Headers(init?.headers);

    // Route-specific failure checks
    for (const [pattern, fail] of routeFailures.entries()) {
      const matches = typeof pattern === 'string' ? urlStr.includes(pattern) : pattern.test(urlStr);
      if (matches) {
        return jsonResponse(fail.body, fail.status, fail.headers);
      }
    }

    // ------------------------------------------------------------------------
    // Route 1: POST https://github.com/login/device/code
    // Spike 2 evidence (ADR-0002): Initiates device flow with client_id and scope
    // ------------------------------------------------------------------------
    if (
      url.hostname === 'github.com' &&
      url.pathname === '/login/device/code' &&
      method === 'POST'
    ) {
      let clientId = 'Ov23liq07czKZzdMe8yA';
      let scope = 'repo';

      const bodyText = typeof init?.body === 'string' ? init.body : '';
      if (bodyText) {
        try {
          const parsed = JSON.parse(bodyText);
          clientId = parsed.client_id || clientId;
          scope = parsed.scope || scope;
        } catch {
          const params = new URLSearchParams(bodyText);
          clientId = params.get('client_id') || clientId;
          scope = params.get('scope') || scope;
        }
      }

      const deviceCode = 'dc_' + deterministicSha('dcode', `${clientId}-${clock.now()}`);
      const userCode = 'WDJB-MJHT';
      const expiresIn = 900;
      const interval = 5;

      state.deviceCodes.set(deviceCode, {
        deviceCode,
        userCode,
        verificationUri: 'https://github.com/login/device',
        expiresAt: clock.now() + expiresIn * 1000,
        interval,
        scope,
        pollCount: 0,
        status: 'pending',
      });

      return jsonResponse({
        device_code: deviceCode,
        user_code: userCode,
        verification_uri: 'https://github.com/login/device',
        expires_in: expiresIn,
        interval,
      });
    }

    // ------------------------------------------------------------------------
    // Route 2: POST https://github.com/login/oauth/access_token
    // Spike 2 evidence (ADR-0002): Polls device token (pending, slow_down, expired, denied, success)
    // ------------------------------------------------------------------------
    if (
      url.hostname === 'github.com' &&
      url.pathname === '/login/oauth/access_token' &&
      method === 'POST'
    ) {
      let deviceCode = '';
      const bodyText = typeof init?.body === 'string' ? init.body : '';
      if (bodyText) {
        try {
          const parsed = JSON.parse(bodyText);
          deviceCode = parsed.device_code || '';
        } catch {
          const params = new URLSearchParams(bodyText);
          deviceCode = params.get('device_code') || '';
        }
      }

      // Check scripted response first if present
      if (pollScriptQueue.length > 0) {
        const scripted = pollScriptQueue.shift()!;
        if (scripted === 'pending') {
          return jsonResponse({
            error: 'authorization_pending',
            error_description: 'The authorization request is still pending.',
          });
        }
        if (scripted === 'slow_down') {
          return jsonResponse({
            error: 'slow_down',
            error_description: 'Too many requests have been made in the same window.',
            interval: 10,
          });
        }
        if (scripted === 'expired') {
          return jsonResponse({
            error: 'expired_token',
            error_description: 'The device code has expired.',
          });
        }
        if (scripted === 'denied') {
          return jsonResponse({
            error: 'access_denied',
            error_description: 'The user has denied the authorization request.',
          });
        }
        if (scripted === 'success') {
          const tokenStr = 'gho_' + deterministicSha('tok', `scripted-${clock.now()}`);
          state.tokens.set(tokenStr, {
            token: tokenStr,
            tokenType: 'bearer',
            scope: 'repo',
            login: defaultUser.login,
          });
          return jsonResponse({
            access_token: tokenStr,
            token_type: 'bearer',
            scope: 'repo',
          });
        }
      }

      const record = state.deviceCodes.get(deviceCode);
      if (!record) {
        return jsonResponse(
          { error: 'bad_verification_code', error_description: 'The device code is invalid.' },
          400
        );
      }

      record.pollCount++;
      if (clock.now() > record.expiresAt || record.status === 'expired') {
        return jsonResponse({
          error: 'expired_token',
          error_description: 'The device code has expired.',
        });
      }

      if (record.status === 'denied') {
        return jsonResponse({
          error: 'access_denied',
          error_description: 'The user has denied the authorization request.',
        });
      }

      if (record.status === 'slow_down') {
        record.status = 'pending';
        return jsonResponse({
          error: 'slow_down',
          error_description: 'Too many requests have been made in the same window.',
          interval: record.interval + 5,
        });
      }

      if (record.status === 'success') {
        const tokenStr = 'gho_' + deterministicSha('tok', `${deviceCode}-${clock.now()}`);
        state.tokens.set(tokenStr, {
          token: tokenStr,
          tokenType: 'bearer',
          scope: record.scope,
          login: defaultUser.login,
        });
        return jsonResponse({
          access_token: tokenStr,
          token_type: 'bearer',
          scope: record.scope,
        });
      }

      // Default pending
      return jsonResponse({
        error: 'authorization_pending',
        error_description: 'The authorization request is still pending.',
      });
    }

    // ------------------------------------------------------------------------
    // All api.github.com routes require Bearer Token
    // ------------------------------------------------------------------------
    const token = getAuthToken(reqHeaders);
    if (!token) {
      return jsonResponse(
        { message: 'Bad credentials', documentation_url: 'https://docs.github.com/rest' },
        401
      );
    }

    // ------------------------------------------------------------------------
    // Route 3: GET /user
    // Spike 2 evidence (ADR-0002): Returns user profile with login and rate limits
    // ------------------------------------------------------------------------
    if (url.pathname === '/user' && method === 'GET') {
      const user = state.users.get(token.login) || defaultUser;
      return jsonResponse({
        login: user.login,
        id: user.id,
        name: user.name,
        type: 'User',
      });
    }

    // ------------------------------------------------------------------------
    // Route 4: GET /user/repos
    // UNVERIFIED: Exact pagination structure & collaborator filtering
    // ------------------------------------------------------------------------
    if (url.pathname === '/user/repos' && method === 'GET') {
      const repos = Array.from(state.repos.values()).map((r) => ({
        id: 123456,
        name: r.name,
        full_name: `${r.owner}/${r.name}`,
        owner: { login: r.owner },
        private: r.private,
        default_branch: r.defaultBranch,
        permissions: { push: r.canPush, pull: true, admin: true },
      }));
      return jsonResponse(repos);
    }

    // ------------------------------------------------------------------------
    // Route 5: POST /user/repos
    // UNVERIFIED: Exact real response payload for repo creation
    // ------------------------------------------------------------------------
    if (url.pathname === '/user/repos' && method === 'POST') {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
      const name = body.name || 'unnamed-repo';
      const isPrivate = body.private !== undefined ? Boolean(body.private) : false;
      const key = `${token.login}/${name}`;

      if (state.repos.has(key)) {
        return jsonResponse(
          {
            message: 'Repository creation failed.',
            errors: [{ resource: 'Repository', field: 'name', code: 'already_exists' }],
          },
          422
        );
      }

      const newRepo: MockRepo = {
        owner: token.login,
        name,
        private: isPrivate,
        defaultBranch: 'main',
        canPush: true,
        branches: new Map(),
        commits: new Map(),
        trees: new Map(),
        files: new Map(),
      };

      state.repos.set(key, newRepo);

      return jsonResponse(
        {
          id: 654321,
          name,
          full_name: key,
          owner: { login: token.login },
          private: isPrivate,
          default_branch: 'main',
          permissions: { push: true, pull: true, admin: true },
        },
        201
      );
    }

    // Match /repos/{owner}/{repo} prefix
    const repoMatch = url.pathname.match(/^\/repos\/([^/]+)\/([^/]+)(.*)$/);
    if (!repoMatch) {
      return jsonResponse({ message: 'Not Found' }, 404);
    }

    const owner = repoMatch[1];
    const repoName = repoMatch[2];
    const subPath = repoMatch[3] ?? '';
    if (!owner || !repoName) {
      return jsonResponse({ message: 'Not Found' }, 404);
    }

    const repoKey = `${owner}/${repoName}`;
    let repo = state.repos.get(repoKey);

    // Auto-create repo if not found yet (convenient for test setup)
    if (!repo && (subPath.startsWith('/git/') || subPath.startsWith('/contents/'))) {
      const newRepo: MockRepo = {
        owner,
        name: repoName,
        private: true,
        defaultBranch: 'main',
        canPush: true,
        branches: new Map(),
        commits: new Map(),
        trees: new Map(),
        files: new Map(),
      };
      state.repos.set(repoKey, newRepo);
      repo = newRepo;
    }

    if (!repo) {
      return jsonResponse({ message: 'Not Found' }, 404);
    }

    // ------------------------------------------------------------------------
    // Route 6: GET /repos/{owner}/{repo}
    // ------------------------------------------------------------------------
    if (subPath === '' && method === 'GET') {
      return jsonResponse({
        id: 789012,
        name: repo.name,
        full_name: repoKey,
        owner: { login: repo.owner },
        private: repo.private,
        default_branch: repo.defaultBranch,
        permissions: { push: repo.canPush, pull: true, admin: true },
      });
    }

    // ------------------------------------------------------------------------
    // Route 7: GET /repos/{owner}/{repo}/git/ref/heads/{branch}
    // Spike 4 evidence (ADR-0004): Reads HEAD commit SHA
    // UNVERIFIED: On empty repo, real GitHub returns 404 or 409 "Git Repository is empty."
    // ------------------------------------------------------------------------
    if (
      (subPath.startsWith('/git/ref/heads/') || subPath.startsWith('/git/refs/heads/')) &&
      method === 'GET'
    ) {
      const branch = subPath.startsWith('/git/refs/heads/')
        ? subPath.slice('/git/refs/heads/'.length)
        : subPath.slice('/git/ref/heads/'.length);
      const commitSha = repo.branches.get(branch);

      if (!commitSha) {
        if (repo.branches.size === 0) {
          if (state.emptyRepoRefStatus === 409) {
            return jsonResponse({ message: 'Git Repository is empty.' }, 409);
          }
          return jsonResponse({ message: 'Not Found' }, 404);
        }
        return jsonResponse({ message: 'Not Found' }, 404);
      }

      return jsonResponse({
        ref: `refs/heads/${branch}`,
        node_id: 'MDM6UmVmcmVmczE=',
        url: `https://api.github.com/repos/${repoKey}/git/refs/heads/${branch}`,
        object: {
          sha: commitSha,
          type: 'commit',
          url: `https://api.github.com/repos/${repoKey}/git/commits/${commitSha}`,
        },
      });
    }

    // ------------------------------------------------------------------------
    // Route 8: GET /repos/{owner}/{repo}/git/commits/{sha}
    // Spike 4 evidence (ADR-0004): Reads commit tree SHA (base_tree)
    // ------------------------------------------------------------------------
    if (subPath.startsWith('/git/commits/') && method === 'GET') {
      const sha = subPath.slice('/git/commits/'.length);
      const commit = repo.commits.get(sha);
      if (!commit) {
        return jsonResponse({ message: 'Not Found' }, 404);
      }

      return jsonResponse({
        sha: commit.sha,
        message: commit.message,
        tree: {
          sha: commit.treeSha,
          url: `https://api.github.com/repos/${repoKey}/git/trees/${commit.treeSha}`,
        },
        parents: commit.parentSha
          ? [
              {
                sha: commit.parentSha,
                url: `https://api.github.com/repos/${repoKey}/git/commits/${commit.parentSha}`,
              },
            ]
          : [],
      });
    }

    // ------------------------------------------------------------------------
    if (subPath.startsWith('/git/trees/') && method === 'GET') {
      const branch = decodeURIComponent(subPath.slice('/git/trees/'.length));
      if (!repo.branches.has(branch)) return jsonResponse({ message: 'Not Found' }, 404);
      return jsonResponse({
        truncated: false,
        tree: [...repo.files.keys()].map((path) => ({ path, type: 'blob' })),
      });
    }

    // Route 9: POST /repos/{owner}/{repo}/git/trees
    // Spike 4 evidence (ADR-0004): Merges base_tree and returns deterministic tree SHA
    // ------------------------------------------------------------------------
    if (subPath === '/git/trees' && method === 'POST') {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
      const baseTreeSha = body.base_tree as string | undefined;
      const items = Array.isArray(body.tree) ? body.tree : [];

      const newTreeMap = new Map<string, string>();
      if (baseTreeSha && repo.trees.has(baseTreeSha)) {
        for (const [p, c] of repo.trees.get(baseTreeSha)!.entries()) {
          newTreeMap.set(p, c);
        }
      }

      for (const item of items) {
        if (item.content !== undefined) {
          newTreeMap.set(item.path, String(item.content));
        }
      }

      // Compute deterministic tree SHA based on sorted paths and content
      const sortedKeys = Array.from(newTreeMap.keys()).sort();
      const treeFingerprint = sortedKeys.map((k) => `${k}:${newTreeMap.get(k)}`).join(';');
      const treeSha = deterministicSha('tree', treeFingerprint);

      repo.trees.set(treeSha, newTreeMap);

      return jsonResponse({
        sha: treeSha,
        url: `https://api.github.com/repos/${repoKey}/git/trees/${treeSha}`,
        tree: sortedKeys.map((k) => ({
          path: k,
          mode: '100644',
          type: 'blob',
          size: Buffer.byteLength(newTreeMap.get(k) || '', 'utf-8'),
          sha: deterministicSha('blob', newTreeMap.get(k) || ''),
        })),
        truncated: false,
      });
    }

    // ------------------------------------------------------------------------
    // Route 10: POST /repos/{owner}/{repo}/git/commits
    // Spike 4 evidence (ADR-0004): Creates commit object
    // ------------------------------------------------------------------------
    if (subPath === '/git/commits' && method === 'POST') {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
      const message = body.message || 'commit';
      const treeSha = body.tree || '';
      const parents = Array.isArray(body.parents) ? body.parents : [];
      const parentSha = parents[0] as string | undefined;

      const commitSha = deterministicSha(
        'cmt',
        `${treeSha}-${parentSha || ''}-${message}-${clock.now()}`
      );
      const newCommit: MockCommit = {
        sha: commitSha,
        message,
        treeSha,
        parentSha,
        author: {
          name: 'octocat',
          email: 'octocat' + '@' + 'users.noreply.github.com',
          date: new Date(clock.now()).toISOString(),
        },
      };

      repo.commits.set(commitSha, newCommit);

      return jsonResponse(
        {
          sha: commitSha,
          message,
          tree: { sha: treeSha },
          parents: parents.map((p: string) => ({ sha: p })),
        },
        201
      );
    }

    // ------------------------------------------------------------------------
    // Route 11: PATCH /repos/{owner}/{repo}/git/refs/heads/{branch}
    // Spike 4 evidence (ADR-0004): Updates branch ref with force:false
    // ------------------------------------------------------------------------
    if (
      (subPath.startsWith('/git/refs/heads/') || subPath.startsWith('/git/ref/heads/')) &&
      method === 'PATCH'
    ) {
      const branch = subPath.startsWith('/git/refs/heads/')
        ? subPath.slice('/git/refs/heads/'.length)
        : subPath.slice('/git/ref/heads/'.length);
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
      const newCommitSha = body.sha;
      const force = Boolean(body.force);

      if (force) {
        return jsonResponse(
          { message: 'Force push is strictly forbidden per HackerSync guardrails' },
          422
        );
      }

      // Check conflict injection
      refUpdateCount++;
      if (conflictOnRefUpdateN !== null && refUpdateCount === conflictOnRefUpdateN) {
        return jsonResponse(
          {
            message: 'Update is not a fast forward',
            documentation_url: 'https://docs.github.com/rest',
          },
          422
        );
      }

      repo.branches.set(branch, newCommitSha);

      // Update working tree files to reflect commit's tree
      const commit = repo.commits.get(newCommitSha);
      if (commit && repo.trees.has(commit.treeSha)) {
        for (const [p, c] of repo.trees.get(commit.treeSha)!.entries()) {
          repo.files.set(p, c);
        }
      }

      return jsonResponse({
        ref: `refs/heads/${branch}`,
        object: {
          sha: newCommitSha,
          type: 'commit',
        },
      });
    }

    // ------------------------------------------------------------------------
    // Route 12: GET /repos/{owner}/{repo}/contents/{path}
    // Spike 4 evidence (ADR-0004): Reads file content (base64) or directory listing
    // Returns 404 if raw path contains %2F (must encode per-segment)
    // ------------------------------------------------------------------------
    if (subPath.startsWith('/contents/') && method === 'GET') {
      const rawPath = subPath.slice('/contents/'.length);
      if (rawPath.includes('%2F') || rawPath.includes('%2f')) {
        return jsonResponse({ message: 'Not Found' }, 404);
      }
      const filePath = decodeURIComponent(rawPath);
      const content = repo.files.get(filePath);

      if (content !== undefined) {
        return jsonResponse({
          name: filePath.split('/').pop(),
          path: filePath,
          sha: deterministicSha('blob', content),
          size: Buffer.byteLength(content, 'utf-8'),
          content: Buffer.from(content, 'utf-8').toString('base64'),
          encoding: 'base64',
        });
      }

      // Check if filePath is a directory containing files
      const prefix = filePath === '' ? '' : `${filePath}/`;
      const matchingFiles = Array.from(repo.files.keys()).filter((p) => p.startsWith(prefix));
      if (matchingFiles.length > 0) {
        const directEntries = new Set<string>();
        const listing = [];
        for (const fullPath of matchingFiles) {
          const rel = fullPath.slice(prefix.length);
          const segment = rel.split('/')[0]!;
          if (!directEntries.has(segment)) {
            directEntries.add(segment);
            const isDir = rel.includes('/');
            listing.push({
              name: segment,
              path: prefix ? `${prefix}${segment}` : segment,
              type: isDir ? 'dir' : 'file',
            });
          }
        }
        return jsonResponse(listing);
      }

      return jsonResponse({ message: 'Not Found' }, 404);
    }

    // ------------------------------------------------------------------------
    // Route 13: PUT /repos/{owner}/{repo}/contents/{path}
    // Spike 4 evidence (ADR-0004): Creates initial file (bootstrap empty repo)
    // Returns 404 if raw path contains %2F (must encode per-segment)
    // ------------------------------------------------------------------------
    if (subPath.startsWith('/contents/') && method === 'PUT') {
      const rawPath = subPath.slice('/contents/'.length);
      if (rawPath.includes('%2F') || rawPath.includes('%2f')) {
        return jsonResponse({ message: 'Not Found' }, 404);
      }
      const filePath = decodeURIComponent(rawPath);
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
      const base64Content = body.content || '';
      const message = body.message || 'Initialize repository';
      const branch = body.branch || repo.defaultBranch || 'main';

      const fileContent = Buffer.from(base64Content, 'base64').toString('utf-8');
      repo.files.set(filePath, fileContent);

      const treeMap = new Map([[filePath, fileContent]]);
      const treeSha = deterministicSha('tree', `${filePath}:${fileContent}`);
      repo.trees.set(treeSha, treeMap);

      const commitSha = deterministicSha('cmt', `bootstrap-${clock.now()}`);
      repo.commits.set(commitSha, {
        sha: commitSha,
        message,
        treeSha,
        author: {
          name: 'octocat',
          email: 'octocat' + '@' + 'users.noreply.github.com',
          date: new Date(clock.now()).toISOString(),
        },
      });

      repo.branches.set(branch, commitSha);

      return jsonResponse(
        {
          content: {
            name: filePath.split('/').pop(),
            path: filePath,
            sha: deterministicSha('blob', fileContent),
          },
          commit: {
            sha: commitSha,
          },
        },
        201
      );
    }

    // Fallback 404 for unknown route
    return jsonResponse(
      { message: `Route not implemented in mock: ${method} ${url.pathname}` },
      404
    );
  };

  return {
    fetch: mockFetch,
    state,
    inject,
  };
}
