/**
 * src/adapters/github/committer.ts
 *
 * REST Git Data committer implementation conforming to ADR-0004 & QUALITY.md:
 * - Atomic commits (all problem files committed together)
 * - Tree-level idempotency (skips commit & ref update if tree sha == base_tree)
 * - Empty repository bootstrap (auto initial commit via Contents API)
 * - Ref conflict retry loop (up to 3 attempts with cache: 'no-store' re-reads)
 * - Dual path safety (assertAllowedPath checked before any network call)
 * - Unowned directory collision protection (OWNERSHIP_MARKER checked on existing READMEs)
 */

import '../../shared/zod-config.ts';
import { type Result, ok, err } from '../../shared/result.ts';
import { ErrorCode } from '../../shared/errors.ts';
import type { Committer, CommitParams, CommitResult } from '../../shared/ports.ts';
import { assertAllowedPath } from '../../core/pathing.ts';
import { readProblemLink } from '../../core/readme.ts';
import type { GitHubClient } from './api.ts';
import { inspectRemoteProblemFolder } from './reconcile.ts';
import {
  RefResponseSchema,
  CommitResponseSchema,
  TreeResponseSchema,
  CreateUpdateFileResponseSchema,
  EmptyBodySchema,
} from './schemas.ts';

function toBase64(text: string): string {
  if (typeof globalThis.Buffer !== 'undefined') {
    return globalThis.Buffer.from(text, 'utf8').toString('base64');
  }
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

export const MAX_REF_CONFLICT_RETRIES = 3;

function getProblemFolder(filePath: string, nameDir?: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  let rel = normalized;
  if (nameDir) {
    const prefix = nameDir.endsWith('/') ? nameDir : `${nameDir}/`;
    if (rel.startsWith(prefix)) {
      rel = rel.slice(prefix.length);
    }
  }
  const segments = rel.split('/');
  return segments[0] || '';
}

export class GitDataCommitter implements Committer {
  constructor(private readonly client: GitHubClient) {}

  /**
   * Bootstraps an empty repository with an initial README.md commit via Contents API.
   * ADR-0004: Empty repos lack HEAD refs required for Git Data tree operations.
   */
  async bootstrapEmptyRepo(repo: {
    owner: string;
    name: string;
    defaultBranch?: string | undefined;
  }): Promise<Result<void, ErrorCode>> {
    const branch = repo.defaultBranch || 'main';
    const content = toBase64(
      '# HackerSync Solutions\n\nInitial repository bootstrap by HackerSync.\n'
    );

    const res = await this.client.put(
      `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/contents/README.md`,
      {
        message: 'Initial commit from HackerSync',
        content,
        branch,
      },
      undefined,
      CreateUpdateFileResponseSchema
    );

    if (!res.ok) {
      return err(res.error.code);
    }

    return ok(undefined);
  }

  /**
   * Commits one or more solution files atomically using Git Data API.
   */
  async commit(params: CommitParams): Promise<Result<CommitResult, ErrorCode>> {
    // ------------------------------------------------------------------------
    // Guard 1: Dual Path Safety (assert before any network operations)
    // ------------------------------------------------------------------------
    if (!params.files || params.files.length === 0) {
      return err(ErrorCode.BAD_REQUEST);
    }

    for (const file of params.files) {
      const allowed = assertAllowedPath(file.path, params.nameDir);
      if (!allowed.ok) {
        return err(ErrorCode.PATH_REJECTED);
      }
    }

    const branch = params.branch || 'main';
    const owner = params.owner;
    const repo = params.repo;

    // ------------------------------------------------------------------------
    // Guard 2: Unowned Directory Collision Check (QUALITY §4.3 & Item 6)
    // ------------------------------------------------------------------------
    const problemFolders = new Set<string>();
    for (const file of params.files) {
      const folder = getProblemFolder(file.path, params.nameDir);
      if (folder) {
        problemFolders.add(folder);
      }
    }

    const verifyFolders = async (ref: string): Promise<Result<void, ErrorCode>> => {
      for (const folder of problemFolders) {
        const folderRelPath = params.nameDir ? `${params.nameDir}/${folder}` : folder;
        const readme = params.files.find((file) => file.path === `${folderRelPath}/README.md`);
        const problemUrl = readme ? readProblemLink(readme.content) : undefined;
        const knownOwned = params.ownedFolders?.has(folder) === true;
        if (knownOwned && !problemUrl) continue;
        const existing = await inspectRemoteProblemFolder(this.client, {
          owner,
          repo,
          branch: ref,
          folderRelPath,
          knownOwned,
          problemUrl,
        });
        if (!existing.ok) return existing;
      }
      return ok(undefined);
    };
    // ------------------------------------------------------------------------
    // Step 1: Probe branch ref and bootstrap if empty
    // ------------------------------------------------------------------------
    let headSha: string | null;
    const refEndpoint = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(branch)}`;
    const initialRefRes = await this.client.get(
      refEndpoint,
      { cache: 'no-store' },
      RefResponseSchema
    );

    if (!initialRefRes.ok) {
      // Empty repo indicator: 404 or 409
      if (
        initialRefRes.error.status === 404 ||
        initialRefRes.error.status === 409 ||
        initialRefRes.error.code === ErrorCode.REPO_MISSING ||
        initialRefRes.error.code === ErrorCode.REF_CONFLICT
      ) {
        const bootstrapRes = await this.bootstrapEmptyRepo({
          owner,
          name: repo,
          defaultBranch: branch,
        });
        if (!bootstrapRes.ok) {
          return err(bootstrapRes.error);
        }

        // Re-read branch ref after bootstrap
        const postBootstrapRef = await this.client.get(
          refEndpoint,
          { cache: 'no-store' },
          RefResponseSchema
        );
        if (!postBootstrapRef.ok || !postBootstrapRef.value.object?.sha) {
          return err(postBootstrapRef.ok ? ErrorCode.UNKNOWN : postBootstrapRef.error.code);
        }
        headSha = postBootstrapRef.value.object.sha;
      } else {
        return err(initialRefRes.error.code);
      }
    } else {
      headSha = initialRefRes.value.object?.sha ?? null;
    }

    if (!headSha) {
      return err(ErrorCode.UNKNOWN);
    }

    // ------------------------------------------------------------------------
    // Commit & Conflict Retry Loop (ADR-0004: max 3 attempts)
    // ------------------------------------------------------------------------
    for (let attempt = 1; attempt <= MAX_REF_CONFLICT_RETRIES; attempt++) {
      // If retrying, re-read HEAD commit with cache: 'no-store'
      if (attempt > 1) {
        const reloadRef = await this.client.get(
          refEndpoint,
          { cache: 'no-store' },
          RefResponseSchema
        );
        if (!reloadRef.ok || !reloadRef.value.object?.sha) {
          return err(reloadRef.ok ? ErrorCode.REF_CONFLICT : reloadRef.error.code);
        }
        headSha = reloadRef.value.object.sha;
      }

      const ownership = await verifyFolders(headSha);
      if (!ownership.ok) return ownership;

      // Step 2: Read commit to get base_tree
      const commitRes = await this.client.get(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/commits/${encodeURIComponent(headSha)}`,
        { cache: 'no-store' },
        CommitResponseSchema
      );
      if (!commitRes.ok || !commitRes.value.tree?.sha) {
        return err(commitRes.ok ? ErrorCode.UNKNOWN : commitRes.error.code);
      }
      const baseTreeSha = commitRes.value.tree.sha;

      // Step 3: Post new tree
      const treePayload = {
        base_tree: baseTreeSha,
        tree: params.files.map((f) => ({
          path: f.path,
          mode: '100644',
          type: 'blob',
          content: f.content,
        })),
      };

      const treeRes = await this.client.post(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees`,
        treePayload,
        undefined,
        TreeResponseSchema
      );

      if (!treeRes.ok || !treeRes.value.sha) {
        return err(treeRes.ok ? ErrorCode.UNKNOWN : treeRes.error.code);
      }
      const newTreeSha = treeRes.value.sha;

      // Step 4: Tree-Level Idempotency Check (ADR-0004 Decision #6)
      if (newTreeSha === baseTreeSha) {
        return ok({
          status: 'noop',
          treeSha: newTreeSha,
        });
      }

      // Step 5: Post commit
      const newCommitPayload = {
        message: params.message,
        tree: newTreeSha,
        parents: [headSha],
      };

      const newCommitRes = await this.client.post(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/commits`,
        newCommitPayload,
        undefined,
        CommitResponseSchema
      );

      if (!newCommitRes.ok || !newCommitRes.value.sha) {
        return err(newCommitRes.ok ? ErrorCode.UNKNOWN : newCommitRes.error.code);
      }
      const newCommitSha = newCommitRes.value.sha;
      const commitUrl = newCommitRes.value.html_url;

      // Step 6: Update reference (PATCH with force: false)
      const patchRefEndpoint = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs/heads/${encodeURIComponent(branch)}`;
      const patchRes = await this.client.patch(
        patchRefEndpoint,
        {
          sha: newCommitSha,
          force: false,
        },
        undefined,
        EmptyBodySchema
      );

      if (patchRes.ok) {
        return ok({
          status: 'committed',
          commitSha: newCommitSha,
          treeSha: newTreeSha,
          ...(commitUrl ? { url: commitUrl } : {}),
        });
      }

      // If ref conflict (409/422), retry up to 3 times
      if (
        patchRes.error.code === ErrorCode.REF_CONFLICT ||
        patchRes.error.status === 409 ||
        patchRes.error.status === 422
      ) {
        if (attempt < MAX_REF_CONFLICT_RETRIES) {
          continue;
        }
        return err(ErrorCode.REF_CONFLICT);
      }

      // Other fatal error
      return err(patchRes.error.code);
    }

    return err(ErrorCode.REF_CONFLICT);
  }
}

export function createGitDataCommitter(client: GitHubClient): Committer {
  return new GitDataCommitter(client);
}
