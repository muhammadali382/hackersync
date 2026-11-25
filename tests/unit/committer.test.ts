import { describe, expect, it } from 'vitest';
import { createGitHubClient } from '../../src/adapters/github/api.ts';
import { createGitDataCommitter } from '../../src/adapters/github/committer.ts';
import { createMockGitHub } from '../mocks/github/index.ts';
import { ErrorCode } from '../../src/shared/errors.ts';
import { OWNERSHIP_MARKER } from '../../src/core/pathing.ts';
import { ContentResponseSchema } from '../../src/adapters/github/schemas.ts';

describe('src/adapters/github/committer.ts (Git Data Committer)', () => {
  const clock = { now: () => 1700000000000 };

  it('rejects forbidden paths before making any network calls (Dual Path Safety)', async () => {
    const mock = createMockGitHub({ clock });
    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });
    const committer = createGitDataCommitter(client);

    // Path with directory traversal
    const res1 = await committer.commit({
      owner: 'octocat',
      repo: 'sandbox',
      files: [{ path: '../etc/passwd', content: 'root:x:0:0' }],
      message: 'malicious',
    });
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.error).toBe(ErrorCode.PATH_REJECTED);
    }

    // Path in reserved directory
    const res2 = await committer.commit({
      owner: 'octocat',
      repo: 'sandbox',
      files: [{ path: '.github/workflows/deploy.yml', content: 'name: deploy' }],
      message: 'workflow',
    });
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.error).toBe(ErrorCode.PATH_REJECTED);
    }

    // Direct root README.md modification outside bootstrap
    const res3 = await committer.commit({
      owner: 'octocat',
      repo: 'sandbox',
      files: [{ path: 'README.md', content: 'root overwrite' }],
      message: 'overwrite',
    });
    expect(res3.ok).toBe(false);
    if (!res3.ok) {
      expect(res3.error).toBe(ErrorCode.PATH_REJECTED);
    }
  });

  it('commits two files atomically to an existing repository', async () => {
    const mock = createMockGitHub({ clock });
    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });
    const committer = createGitDataCommitter(client);

    // Bootstrap first
    await committer.bootstrapEmptyRepo({ owner: 'octocat', name: 'solutions' });

    const files = [
      { path: 'two-sum/Solution.py', content: 'print("two sum")' },
      { path: 'two-sum/README.md', content: `${OWNERSHIP_MARKER}\n# Two Sum` },
    ];

    const res = await committer.commit({
      owner: 'octocat',
      repo: 'solutions',
      files,
      message: 'Sync: Two Sum',
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.status).toBe('committed');
    expect(res.value.commitSha).toBeDefined();
    expect(res.value.treeSha).toBeDefined();
  });

  it('skips empty commit when identical tree is committed (Tree-Level Idempotency ADR-0004)', async () => {
    const mock = createMockGitHub({ clock });
    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });
    const committer = createGitDataCommitter(client);

    await committer.bootstrapEmptyRepo({ owner: 'octocat', name: 'solutions' });

    const files = [
      { path: 'two-sum/Solution.py', content: 'print("two sum")' },
      { path: 'two-sum/README.md', content: `${OWNERSHIP_MARKER}\n# Two Sum` },
    ];

    // Push 1: committed
    const res1 = await committer.commit({
      owner: 'octocat',
      repo: 'solutions',
      files,
      message: 'Sync: Two Sum',
    });
    expect(res1.ok).toBe(true);
    if (!res1.ok) return;
    expect(res1.value.status).toBe('committed');

    // Push 2 with identical content: noop
    const res2 = await committer.commit({
      owner: 'octocat',
      repo: 'solutions',
      files,
      message: 'Sync: Two Sum again',
    });
    expect(res2.ok).toBe(true);
    if (!res2.ok) return;
    expect(res2.value.status).toBe('noop');
  });

  it('bootstraps empty repository returning 404 ref status on first commit', async () => {
    const mock = createMockGitHub({ clock });
    mock.inject.setEmptyRepo('octocat', 'empty-404', 404);

    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });
    const committer = createGitDataCommitter(client);

    const res = await committer.commit({
      owner: 'octocat',
      repo: 'empty-404',
      files: [
        { path: 'simple-array-sum/Solution.cpp', content: 'int main() {}' },
        { path: 'simple-array-sum/README.md', content: `${OWNERSHIP_MARKER}\n# Simple Array Sum` },
      ],
      message: 'Sync: Simple Array Sum',
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.status).toBe('committed');
  });

  it('bootstraps empty repository returning 409 ref status on first commit', async () => {
    const mock = createMockGitHub({ clock });
    mock.inject.setEmptyRepo('octocat', 'empty-409', 409);

    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });
    const committer = createGitDataCommitter(client);

    const res = await committer.commit({
      owner: 'octocat',
      repo: 'empty-409',
      files: [
        { path: 'simple-array-sum/Solution.java', content: 'class Solution {}' },
        { path: 'simple-array-sum/README.md', content: `${OWNERSHIP_MARKER}\n# Simple Array Sum` },
      ],
      message: 'Sync: Simple Array Sum',
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.status).toBe('committed');
  });

  it('retries on branch reference race (409 conflict) and succeeds on rebase (ADR-0004)', async () => {
    const mock = createMockGitHub({ clock });
    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });
    const committer = createGitDataCommitter(client);

    await committer.bootstrapEmptyRepo({ owner: 'octocat', name: 'race-repo' });

    // Inject conflict on the 1st PATCH ref update
    mock.inject.conflictOnNthRefUpdate(1);

    const res = await committer.commit({
      owner: 'octocat',
      repo: 'race-repo',
      files: [
        { path: 'race-problem/Solution.py', content: 'print("race")' },
        { path: 'race-problem/README.md', content: `${OWNERSHIP_MARKER}\n# Race Problem` },
      ],
      message: 'Sync: Race Problem',
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.status).toBe('committed');
  });

  it('fails with COLLISION_UNOWNED_PATH if problem folder README lacks OWNERSHIP_MARKER', async () => {
    const mock = createMockGitHub({ clock });
    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });
    const committer = createGitDataCommitter(client);

    await committer.bootstrapEmptyRepo({ owner: 'octocat', name: 'collision-repo' });

    // Seed existing problem folder created manually (without HackerSync ownership marker)
    await client.put(
      '/repos/octocat/collision-repo/contents/manual-problem/README.md',
      {
        message: 'Manual problem added by user',
        content: Buffer.from('# Manual Problem\nThis was written by hand.').toString('base64'),
      },
      undefined,
      ContentResponseSchema
    );

    const res = await committer.commit({
      owner: 'octocat',
      repo: 'collision-repo',
      files: [
        { path: 'manual-problem/Solution.py', content: 'print("hackersync")' },
        { path: 'manual-problem/README.md', content: `${OWNERSHIP_MARKER}\n# Manual Problem` },
      ],
      message: 'Sync: Manual Problem',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toBe(ErrorCode.COLLISION_UNOWNED_PATH);
    }
  });

  it('bypasses remote check when problem folder is present in ownedFolders set', async () => {
    const mock = createMockGitHub({ clock });
    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });
    const committer = createGitDataCommitter(client);

    await committer.bootstrapEmptyRepo({ owner: 'octocat', name: 'owned-repo' });

    const res = await committer.commit({
      owner: 'octocat',
      repo: 'owned-repo',
      files: [
        { path: 'owned-problem/Solution.py', content: 'print("owned")' },
        { path: 'owned-problem/README.md', content: `${OWNERSHIP_MARKER}\n# Owned Problem` },
      ],
      message: 'Sync: Owned Problem',
      ownedFolders: new Set(['owned-problem']),
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.status).toBe('committed');
  });

  it('encodes paths per-segment and does not send %2F for multi-segment paths (Item 5)', async () => {
    const mock = createMockGitHub({ clock });
    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });
    const committer = createGitDataCommitter(client);

    await committer.bootstrapEmptyRepo({ owner: 'octocat', name: 'segment-repo' });

    // Seed existing problem folder with an unowned README without marker
    await client.put(
      '/repos/octocat/segment-repo/contents/algorithms/warmup/README.md',
      {
        message: 'Seed readme without marker',
        content: Buffer.from('# Unowned Warmup\nNo marker here.').toString('base64'),
      },
      undefined,
      ContentResponseSchema
    );

    // If committer encodes path as algorithms%2Fwarmup%2FREADME.md, mock returns 404,
    // and a buggy committer treats 404 as safe and commits instead of detecting collision!
    const res = await committer.commit({
      owner: 'octocat',
      repo: 'segment-repo',
      nameDir: 'algorithms',
      files: [
        { path: 'algorithms/warmup/Solution.py', content: 'print("warmup")' },
        { path: 'algorithms/warmup/README.md', content: `${OWNERSHIP_MARKER}\n# Warmup` },
      ],
      message: 'Sync: Warmup',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toBe(ErrorCode.COLLISION_UNOWNED_PATH);
    }
  });

  it('refuses commit with COLLISION_UNOWNED_PATH if foreign folder exists without README (Item 6)', async () => {
    const mock = createMockGitHub({ clock });
    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });
    const committer = createGitDataCommitter(client);

    await committer.bootstrapEmptyRepo({ owner: 'octocat', name: 'collision-noreadme' });

    // User pre-created foreign file in problem folder without a README
    await client.put(
      '/repos/octocat/collision-noreadme/contents/unowned-folder/script.py',
      {
        message: 'Foreign file',
        content: Buffer.from('print("foreign")').toString('base64'),
      },
      undefined,
      ContentResponseSchema
    );

    const res = await committer.commit({
      owner: 'octocat',
      repo: 'collision-noreadme',
      files: [
        { path: 'unowned-folder/Solution.py', content: 'print("sol")' },
        { path: 'unowned-folder/README.md', content: `${OWNERSHIP_MARKER}\n# Solution` },
      ],
      message: 'Sync: unowned',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toBe(ErrorCode.COLLISION_UNOWNED_PATH);
    }
  });

  it('fails closed when folder ownership check encounters a 5xx error (Item 6)', async () => {
    const mock = createMockGitHub({ clock });
    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });
    const committer = createGitDataCommitter(client);

    await committer.bootstrapEmptyRepo({ owner: 'octocat', name: 'server-err-repo' });

    mock.inject.failRoute('/contents/some-problem', 500, { message: 'Internal Server Error' });

    const res = await committer.commit({
      owner: 'octocat',
      repo: 'server-err-repo',
      files: [
        { path: 'some-problem/Solution.py', content: 'print("sol")' },
        { path: 'some-problem/README.md', content: `${OWNERSHIP_MARKER}\n# Solution` },
      ],
      message: 'Sync: error',
    });

    // 5xx status from GitHub REST API maps to ErrorCode.NETWORK per QUALITY.md §5 error taxonomy
    // (5xx/network/timeouts all map to NETWORK with retry). Committer fails closed and rejects commit.
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toBe(ErrorCode.NETWORK);
    }
  });

  it('fails closed with ADAPTER_SCHEMA_MISMATCH on malformed ref and never commits (0.1)', async () => {
    const mock = createMockGitHub({ clock });
    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });
    const committer = createGitDataCommitter(client);

    await committer.bootstrapEmptyRepo({ owner: 'octocat', name: 'schema-repo' });
    const commitCountBefore = mock.state.repos.get('octocat/schema-repo')?.commits.size ?? 0;

    // Inject malformed ref response (missing object.sha)
    mock.inject.failRoute('/git/ref/heads/main', 200, undefined, {
      ref: 'refs/heads/main',
      object: {},
    });

    const res = await committer.commit({
      owner: 'octocat',
      repo: 'schema-repo',
      files: [
        { path: 'test-prob/Solution.py', content: 'print("test")' },
        { path: 'test-prob/README.md', content: `${OWNERSHIP_MARKER}\n# Solution` },
      ],
      message: 'Sync: test',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toBe(ErrorCode.ADAPTER_SCHEMA_MISMATCH);
    }
    // Zero additional commits made
    expect(mock.state.repos.get('octocat/schema-repo')?.commits.size).toBe(commitCountBefore);
  });

  it('fails closed with ADAPTER_SCHEMA_MISMATCH on malformed commit and never commits (0.1)', async () => {
    const mock = createMockGitHub({ clock });
    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });
    const committer = createGitDataCommitter(client);

    await committer.bootstrapEmptyRepo({ owner: 'octocat', name: 'schema-repo-2' });
    const commitCountBefore = mock.state.repos.get('octocat/schema-repo-2')?.commits.size ?? 0;

    // Inject malformed commit response (missing tree.sha)
    mock.inject.failRoute(/\/git\/commits\//, 200, undefined, { sha: 'a'.repeat(40), tree: {} });

    const res = await committer.commit({
      owner: 'octocat',
      repo: 'schema-repo-2',
      files: [
        { path: 'test-prob/Solution.py', content: 'print("test")' },
        { path: 'test-prob/README.md', content: `${OWNERSHIP_MARKER}\n# Solution` },
      ],
      message: 'Sync: test',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toBe(ErrorCode.ADAPTER_SCHEMA_MISMATCH);
    }
    expect(mock.state.repos.get('octocat/schema-repo-2')?.commits.size).toBe(commitCountBefore);
  });

  it('fails closed with ADAPTER_SCHEMA_MISMATCH on malformed tree and never commits (0.1)', async () => {
    const mock = createMockGitHub({ clock });
    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });
    const committer = createGitDataCommitter(client);

    await committer.bootstrapEmptyRepo({ owner: 'octocat', name: 'schema-repo-3' });
    const commitCountBefore = mock.state.repos.get('octocat/schema-repo-3')?.commits.size ?? 0;

    // Inject malformed tree response (missing sha)
    mock.inject.failRoute('/git/trees', 200, undefined, { bad_field: true });

    const res = await committer.commit({
      owner: 'octocat',
      repo: 'schema-repo-3',
      files: [
        { path: 'test-prob/Solution.py', content: 'print("test")' },
        { path: 'test-prob/README.md', content: `${OWNERSHIP_MARKER}\n# Solution` },
      ],
      message: 'Sync: test',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toBe(ErrorCode.ADAPTER_SCHEMA_MISMATCH);
    }
    expect(mock.state.repos.get('octocat/schema-repo-3')?.commits.size).toBe(commitCountBefore);
  });

  it('fails closed with ADAPTER_SCHEMA_MISMATCH on malformed contents check (0.1)', async () => {
    const mock = createMockGitHub({ clock });
    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });
    const committer = createGitDataCommitter(client);

    await committer.bootstrapEmptyRepo({ owner: 'octocat', name: 'schema-repo-4' });
    const commitCountBefore = mock.state.repos.get('octocat/schema-repo-4')?.commits.size ?? 0;

    // Inject malformed contents response (number instead of object/array)
    mock.inject.failRoute('/contents/test-prob', 200, undefined, 12345);

    const res = await committer.commit({
      owner: 'octocat',
      repo: 'schema-repo-4',
      files: [
        { path: 'test-prob/Solution.py', content: 'print("test")' },
        { path: 'test-prob/README.md', content: `${OWNERSHIP_MARKER}\n# Solution` },
      ],
      message: 'Sync: test',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toBe(ErrorCode.ADAPTER_SCHEMA_MISMATCH);
    }
    expect(mock.state.repos.get('octocat/schema-repo-4')?.commits.size).toBe(commitCountBefore);
  });
});
