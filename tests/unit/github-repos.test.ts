import { describe, expect, it } from 'vitest';
import { createGitHubClient } from '../../src/adapters/github/api.ts';
import { listRepos, createRepo, verifyRepo } from '../../src/adapters/github/repos.ts';
import { createMockGitHub } from '../mocks/github/index.ts';
import { ErrorCode } from '../../src/shared/errors.ts';
import { RepoResponseSchema, ContentResponseSchema } from '../../src/adapters/github/schemas.ts';

describe('src/adapters/github/repos.ts (GitHub Repo Operations)', () => {
  const clock = { now: () => 1700000000000 };

  it('lists repositories and maps them to RepoSummary format', async () => {
    const mock = createMockGitHub({ clock });
    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });

    // Create 2 repos in mock
    await client.post(
      '/user/repos',
      { name: 'repo-one', private: true },
      undefined,
      RepoResponseSchema
    );
    await client.post(
      '/user/repos',
      { name: 'repo-two', private: false },
      undefined,
      RepoResponseSchema
    );

    const res = await listRepos(client);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.length).toBeGreaterThanOrEqual(2);
    const r1 = res.value.find((r) => r.name === 'repo-one');
    const r2 = res.value.find((r) => r.name === 'repo-two');

    expect(r1).toBeDefined();
    expect(r1?.private).toBe(true);
    expect(r1?.owner).toBe('octocat');
    expect(r1?.canPush).toBe(true);

    expect(r2).toBeDefined();
    expect(r2?.private).toBe(false);
  });

  it('creates private repository by default with auto_init: false (QUALITY §4.2)', async () => {
    const mock = createMockGitHub({ clock });
    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });

    const res = await createRepo(client, { name: 'my-hackersync-solutions' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.name).toBe('my-hackersync-solutions');
    expect(res.value.private).toBe(true);
    expect(res.value.owner).toBe('octocat');
    expect(res.value.canPush).toBe(true);
  });

  it('verifies existing non-empty repository', async () => {
    const mock = createMockGitHub({ clock });
    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });

    // Create and seed a commit
    await createRepo(client, { name: 'active-repo' });
    await client.put(
      '/repos/octocat/active-repo/contents/README.md',
      {
        message: 'Initial commit',
        content: Buffer.from('# Active Repo').toString('base64'),
      },
      undefined,
      ContentResponseSchema
    );

    const res = await verifyRepo(client, 'octocat', 'active-repo');
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.exists).toBe(true);
    expect(res.value.private).toBe(true);
    expect(res.value.canPush).toBe(true);
    expect(res.value.isEmpty).toBe(false);
  });

  it('verifies empty repository returning 404 on git/ref/heads/main (ADR-0004)', async () => {
    const mock = createMockGitHub({ clock });
    mock.inject.setEmptyRepo('octocat', 'empty-repo-404', 404);

    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });

    const res = await verifyRepo(client, 'octocat', 'empty-repo-404');
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.exists).toBe(true);
    expect(res.value.isEmpty).toBe(true);
    expect(res.value.canPush).toBe(true);
  });

  it('verifies empty repository returning 409 "Git Repository is empty" on git/ref/heads/main (ADR-0004)', async () => {
    const mock = createMockGitHub({ clock });
    mock.inject.setEmptyRepo('octocat', 'empty-repo-409', 409);

    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });

    const res = await verifyRepo(client, 'octocat', 'empty-repo-409');
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.exists).toBe(true);
    expect(res.value.isEmpty).toBe(true);
    expect(res.value.canPush).toBe(true);
  });

  it('detects nonexistent repository gracefully', async () => {
    const mock = createMockGitHub({ clock });
    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });

    const res = await verifyRepo(client, 'octocat', 'does-not-exist');
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.exists).toBe(false);
    expect(res.value.canPush).toBe(false);
  });

  it('propagates authentication errors on repo verification', async () => {
    const mock = createMockGitHub({ clock });
    mock.inject.failNext(401, {}, { message: 'Bad credentials' });

    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'invalid-token',
    });

    const res = await verifyRepo(client, 'octocat', 'any-repo');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe(ErrorCode.NEEDS_AUTH);
    }
  });

  it('maps 422 name taken on createRepo to VALIDATION_FAILED', async () => {
    const mock = createMockGitHub({ clock });
    const client = createGitHubClient({
      fetch: mock.fetch,
      clock,
      tokenProvider: () => 'mock-token',
    });

    const first = await createRepo(client, { name: 'duplicate-repo' });
    expect(first.ok).toBe(true);

    const second = await createRepo(client, { name: 'duplicate-repo' });
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.error.code).toBe(ErrorCode.VALIDATION_FAILED);
      expect(second.error.status).toBe(422);
      expect(second.error.message).toContain('already exists');
    }
  });
});
