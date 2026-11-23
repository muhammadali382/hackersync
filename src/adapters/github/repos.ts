/**
 * src/adapters/github/repos.ts
 *
 * GitHub Repository operations: listRepos, createRepo, verifyRepo.
 *
 * UNVERIFIED: Full production response shapes for GET /user/repos, POST /user/repos,
 * and GET /repos/{owner}/{repo} are based on GitHub REST v3 API documentation;
 * unverified against live browser profile (deferred to P2-T9 owner smoke).
 * Defensive property access and fallback defaults are enforced.
 */

import { type Result, ok, err } from '../../shared/result.ts';
import { ErrorCode } from '../../shared/errors.ts';
import type { GitHubClient, GitHubError } from './api.ts';

export interface RepoSummary {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  private: boolean;
  defaultBranch: string;
  canPush: boolean;
}

export interface CreateRepoOptions {
  name: string;
  private?: boolean | undefined;
  description?: string | undefined;
}

export interface RepoVerification {
  exists: boolean;
  private: boolean;
  defaultBranch: string;
  canPush: boolean;
  isEmpty: boolean;
}

export interface ListReposOptions {
  page?: number | undefined;
  perPage?: number | undefined;
}

interface RawGitHubRepo {
  id?: number;
  name?: string;
  full_name?: string;
  owner?: { login?: string };
  private?: boolean;
  default_branch?: string;
  permissions?: { push?: boolean; admin?: boolean };
}

/**
 * Lists repositories where the authenticated user has push access (owner and collaborator).
 * Capped at 100 repositories per page.
 */
export async function listRepos(
  client: GitHubClient,
  options?: ListReposOptions
): Promise<Result<RepoSummary[], GitHubError>> {
  const perPage = Math.min(100, Math.max(1, options?.perPage ?? 100));
  const page = Math.max(1, options?.page ?? 1);

  const endpoint = `/user/repos?per_page=${perPage}&page=${page}&sort=updated&affiliation=owner,collaborator`;
  const res = await client.get<RawGitHubRepo[]>(endpoint);

  if (!res.ok) {
    return res;
  }

  const repos: RepoSummary[] = [];
  const rawList = Array.isArray(res.value) ? res.value : [];

  for (const raw of rawList) {
    if (!raw.name || !raw.owner?.login) {
      continue;
    }
    const canPush = raw.permissions ? Boolean(raw.permissions.push) : true;
    repos.push({
      id: raw.id ?? 0,
      name: raw.name,
      fullName: raw.full_name ?? `${raw.owner.login}/${raw.name}`,
      owner: raw.owner.login,
      private: Boolean(raw.private),
      defaultBranch: raw.default_branch || 'main',
      canPush,
    });
  }

  return ok(repos);
}

/**
 * Creates a repository for the authenticated user.
 * Quality guardrail QUALITY.md §4.2: private by default.
 * auto_init is false to allow bootstrap or empty detection.
 */
export async function createRepo(
  client: GitHubClient,
  options: CreateRepoOptions
): Promise<Result<RepoSummary, GitHubError>> {
  const isPrivate = options.private ?? true;
  const description = options.description ?? 'HackerRank solutions synced by HackerSync';

  const payload = {
    name: options.name,
    private: isPrivate,
    auto_init: false,
    description,
  };

  const res = await client.post<RawGitHubRepo>('/user/repos', payload);
  if (!res.ok) {
    return res;
  }

  const raw = res.value;
  if (!raw.name || !raw.owner?.login) {
    return err({
      code: ErrorCode.ADAPTER_SCHEMA_MISMATCH,
      message: 'GitHub create repo response missing name or owner',
    });
  }

  return ok({
    id: raw.id ?? 0,
    name: raw.name,
    fullName: raw.full_name ?? `${raw.owner.login}/${raw.name}`,
    owner: raw.owner.login,
    private: Boolean(raw.private),
    defaultBranch: raw.default_branch || 'main',
    canPush: raw.permissions ? Boolean(raw.permissions.push) : true,
  });
}

/**
 * Verifies repository existence, privacy status, push permissions, and empty status.
 * ADR-0004: Empty repository check probes git/ref/heads/{defaultBranch}.
 */
export async function verifyRepo(
  client: GitHubClient,
  owner: string,
  name: string
): Promise<Result<RepoVerification, GitHubError>> {
  const repoRes = await client.get<RawGitHubRepo>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`
  );

  if (!repoRes.ok) {
    if (repoRes.error.code === ErrorCode.REPO_MISSING || repoRes.error.status === 404) {
      return ok({
        exists: false,
        private: false,
        defaultBranch: 'main',
        canPush: false,
        isEmpty: true,
      });
    }
    return repoRes;
  }

  const raw = repoRes.value;
  const defaultBranch = raw.default_branch || 'main';
  const canPush = raw.permissions ? Boolean(raw.permissions.push) : false;
  const isPrivate = Boolean(raw.private);

  // Probe default branch reference to check whether repo is empty (0 commits)
  const refRes = await client.get<{ object?: { sha?: string } }>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/ref/heads/${encodeURIComponent(defaultBranch)}`
  );

  let isEmpty = false;
  if (!refRes.ok) {
    // 404 or 409 (Git Repository is empty) indicates zero commits exist
    if (
      refRes.error.status === 404 ||
      refRes.error.status === 409 ||
      refRes.error.code === ErrorCode.REPO_MISSING ||
      refRes.error.code === ErrorCode.REF_CONFLICT
    ) {
      isEmpty = true;
    } else {
      // Other error (rate limit, network, auth) fails verification
      return refRes;
    }
  }

  return ok({
    exists: true,
    private: isPrivate,
    defaultBranch,
    canPush,
    isEmpty,
  });
}
