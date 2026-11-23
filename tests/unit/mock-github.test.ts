import { describe, expect, it } from 'vitest';
import { createMockGitHub } from '../mocks/github/index.ts';

describe('tests/mocks/github/index.ts (In-memory GitHub Mock)', () => {
  it('handles Device Flow initiation and scripted polling sequences', async () => {
    const now = 1000;
    const mock = createMockGitHub({ clock: { now: () => now } });

    // Step 1: Start device flow
    const codeRes = await mock.fetch('https://github.com/login/device/code', {
      method: 'POST',
      body: JSON.stringify({ client_id: 'Ov23liq07czKZzdMe8yA', scope: 'repo' }),
    });
    expect(codeRes.status).toBe(200);
    const codeData = (await codeRes.json()) as {
      device_code: string;
      user_code: string;
      interval: number;
    };
    expect(codeData.device_code).toBeDefined();
    expect(codeData.user_code).toBe('WDJB-MJHT');
    expect(codeData.interval).toBe(5);

    // Step 2: Script polling transitions: pending -> slow_down -> success
    mock.inject.scriptPoll(['pending', 'slow_down', 'success']);

    const poll1 = await mock.fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      body: JSON.stringify({ device_code: codeData.device_code }),
    });
    expect((await poll1.json()) as { error: string }).toEqual({
      error: 'authorization_pending',
      error_description: 'The authorization request is still pending.',
    });

    const poll2 = await mock.fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      body: JSON.stringify({ device_code: codeData.device_code }),
    });
    expect((await poll2.json()) as { error: string }).toEqual({
      error: 'slow_down',
      error_description: 'Too many requests have been made in the same window.',
      interval: 10,
    });

    const poll3 = await mock.fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      body: JSON.stringify({ device_code: codeData.device_code }),
    });
    const successData = (await poll3.json()) as {
      access_token: string;
      token_type: string;
      scope: string;
    };
    expect(successData.access_token).toMatch(/^gho_/);
    expect(successData.token_type).toBe('bearer');
    expect(successData.scope).toBe('repo');
  });

  it('authenticates user and returns profile on GET /user', async () => {
    const mock = createMockGitHub();
    const token = Array.from(mock.state.tokens.keys())[0]!;

    const res = await mock.fetch('https://api.github.com/user', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { login: string; id: number };
    expect(data.login).toBe('octocat');
    expect(data.id).toBe(583231);
  });

  it('rejects unauthenticated calls with 401', async () => {
    const mock = createMockGitHub();
    const res = await mock.fetch('https://api.github.com/user');
    expect(res.status).toBe(401);
  });

  it('supports empty repo with both 404 and 409 status on GET git/ref/heads/main', async () => {
    const mock = createMockGitHub();
    const token = Array.from(mock.state.tokens.keys())[0]!;

    // Case 1: Status 404
    mock.inject.setEmptyRepo('octocat', 'empty-repo-404', 404);
    const res404 = await mock.fetch(
      'https://api.github.com/repos/octocat/empty-repo-404/git/ref/heads/main',
      { headers: { Authorization: `Bearer ${token}` } }
    );
    expect(res404.status).toBe(404);

    // Case 2: Status 409 (Git Repository is empty)
    mock.inject.setEmptyRepo('octocat', 'empty-repo-409', 409);
    const res409 = await mock.fetch(
      'https://api.github.com/repos/octocat/empty-repo-409/git/ref/heads/main',
      { headers: { Authorization: `Bearer ${token}` } }
    );
    expect(res409.status).toBe(409);
    expect(((await res409.json()) as { message: string }).message).toBe('Git Repository is empty.');
  });

  it('bootstraps empty repository via Contents API PUT', async () => {
    const mock = createMockGitHub();
    const token = Array.from(mock.state.tokens.keys())[0]!;
    mock.inject.setEmptyRepo('octocat', 'sandbox-repo', 404);

    const bootstrapRes = await mock.fetch(
      'https://api.github.com/repos/octocat/sandbox-repo/contents/README.md',
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          message: 'Initial commit from HackerSync',
          content: Buffer.from('# HackerSync Sandbox').toString('base64'),
        }),
      }
    );
    expect(bootstrapRes.status).toBe(201);

    // Branch ref is now created
    const refRes = await mock.fetch(
      'https://api.github.com/repos/octocat/sandbox-repo/git/ref/heads/main',
      { headers: { Authorization: `Bearer ${token}` } }
    );
    expect(refRes.status).toBe(200);
    const refData = (await refRes.json()) as { object: { sha: string } };
    expect(refData.object.sha).toBeDefined();

    // Read back README.md
    const readRes = await mock.fetch(
      'https://api.github.com/repos/octocat/sandbox-repo/contents/README.md',
      { headers: { Authorization: `Bearer ${token}` } }
    );
    expect(readRes.status).toBe(200);
    const readData = (await readRes.json()) as { content: string };
    expect(Buffer.from(readData.content, 'base64').toString('utf-8')).toBe('# HackerSync Sandbox');
  });

  it('produces deterministic tree SHA and detects identical content (empty commit prevention)', async () => {
    const mock = createMockGitHub();
    const token = Array.from(mock.state.tokens.keys())[0]!;

    // Create tree 1
    const treeRes1 = await mock.fetch('https://api.github.com/repos/octocat/test/git/trees', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        tree: [
          { path: 'test/Solution.py', mode: '100644', type: 'blob', content: 'print(42)' },
          { path: 'test/README.md', mode: '100644', type: 'blob', content: '# Problem' },
        ],
      }),
    });
    const tree1 = (await treeRes1.json()) as { sha: string };

    // Create tree 2 with identical content -> must have identical tree sha
    const treeRes2 = await mock.fetch('https://api.github.com/repos/octocat/test/git/trees', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        tree: [
          { path: 'test/Solution.py', mode: '100644', type: 'blob', content: 'print(42)' },
          { path: 'test/README.md', mode: '100644', type: 'blob', content: '# Problem' },
        ],
      }),
    });
    const tree2 = (await treeRes2.json()) as { sha: string };

    expect(tree1.sha).toBe(tree2.sha);

    // Tree with base_tree and no changes
    const treeRes3 = await mock.fetch('https://api.github.com/repos/octocat/test/git/trees', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        base_tree: tree1.sha,
        tree: [],
      }),
    });
    const tree3 = (await treeRes3.json()) as { sha: string };
    expect(tree3.sha).toBe(tree1.sha);
  });

  it('rejects force: true on ref updates and supports conflict injection', async () => {
    const mock = createMockGitHub();
    const token = Array.from(mock.state.tokens.keys())[0]!;

    // Force push must be rejected with 422
    const forceRes = await mock.fetch(
      'https://api.github.com/repos/octocat/test/git/refs/heads/main',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ sha: 'cmt_123', force: true }),
      }
    );
    expect(forceRes.status).toBe(422);

    // Conflict injection on 1st update
    mock.inject.conflictOnNthRefUpdate(1);
    const conflictRes = await mock.fetch(
      'https://api.github.com/repos/octocat/test/git/refs/heads/main',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ sha: 'cmt_123', force: false }),
      }
    );
    expect(conflictRes.status).toBe(422);

    // 2nd update succeeds
    const successRes = await mock.fetch(
      'https://api.github.com/repos/octocat/test/git/refs/heads/main',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ sha: 'cmt_123', force: false }),
      }
    );
    expect(successRes.status).toBe(200);
  });

  it('supports fault injection: failNext, rate limits, and network errors', async () => {
    const mock = createMockGitHub();
    const token = Array.from(mock.state.tokens.keys())[0]!;

    // Injected 500 error
    mock.inject.failNext(500, { 'x-custom': 'fail' }, { message: 'Internal Server Error' });
    const errRes = await mock.fetch('https://api.github.com/user', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(errRes.status).toBe(500);

    // Injected rate limit headers
    mock.inject.setRateLimit(0, 1800000000, 60);
    const rateRes = await mock.fetch('https://api.github.com/user', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(rateRes.headers.get('x-ratelimit-remaining')).toBe('0');
    expect(rateRes.headers.get('retry-after')).toBe('60');

    // Injected thrown network error
    mock.inject.throwNextNetworkError('Connection timed out');
    await expect(
      mock.fetch('https://api.github.com/user', {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).rejects.toThrow('Connection timed out');
  });
});
