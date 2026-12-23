/**
 * src/adapters/github/schemas.ts
 *
 * Strict Zod validation schemas for GitHub API response payloads.
 * Only schemas for fields read by the extension; extra fields allowed (.passthrough()).
 * Schema mismatches extract field paths only (zero values, zero bodies).
 */

import '../../shared/zod-config.ts';
import { z } from 'zod';

// ----------------------------------------------------------------------------
// 1. Device Code Response (RFC 8628)
// UNVERIFIED: Full RFC 8628 GitHub device code response; spike 2 verified fields
// ----------------------------------------------------------------------------
export const DeviceCodeResponseSchema = z
  .object({
    device_code: z.string().min(1),
    user_code: z.string().min(1),
    verification_uri: z.string().url(),
    expires_in: z.number().optional(),
    interval: z.number().optional(),
  })
  .passthrough();

export type DeviceCodeResponse = z.infer<typeof DeviceCodeResponseSchema>;

// ----------------------------------------------------------------------------
// 2. Token Poll Response (RFC 8628)
// UNVERIFIED: RFC 8628 GitHub token response; spike 2 verified access_token, error, interval
// ----------------------------------------------------------------------------
export const TokenPollResponseSchema = z
  .object({
    access_token: z.string().optional(),
    token_type: z.string().optional(),
    scope: z.string().optional(),
    expires_in: z.number().optional(),
    refresh_token: z.string().optional(),
    error: z.string().optional(),
    interval: z.number().optional(),
  })
  .passthrough();

export type TokenPollResponse = z.infer<typeof TokenPollResponseSchema>;

// ----------------------------------------------------------------------------
// 3. User Response (GET /user)
// UNVERIFIED: GitHub /user payload; spike 2 verified login, id
// ----------------------------------------------------------------------------
export const UserResponseSchema = z
  .object({
    login: z.string().min(1),
    name: z.string().nullable().optional(),
    avatar_url: z.string().nullable().optional(),
  })
  .passthrough();

export type UserResponse = z.infer<typeof UserResponseSchema>;

// ----------------------------------------------------------------------------
// 4. Repo Response (GET /repos/{owner}/{repo}, POST /user/repos)
// UNVERIFIED: GitHub repo response payload; spike 4 verified id, name, permissions.push
// ----------------------------------------------------------------------------
export const RepoResponseSchema = z
  .object({
    id: z.number().optional(),
    name: z.string().min(1),
    full_name: z.string().optional(),
    private: z.boolean().optional(),
    default_branch: z.string().optional(),
    owner: z
      .object({
        login: z.string().min(1),
      })
      .passthrough(),
    permissions: z
      .object({
        push: z.boolean().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export type RepoResponse = z.infer<typeof RepoResponseSchema>;

// ----------------------------------------------------------------------------
// 5. Repo List Response (GET /user/repos)
// ----------------------------------------------------------------------------
export const RepoListResponseSchema = z.array(RepoResponseSchema);

export type RepoListResponse = z.infer<typeof RepoListResponseSchema>;

// ----------------------------------------------------------------------------
// 6. Ref Response (GET /repos/{owner}/{repo}/git/ref/heads/{branch})
// UNVERIFIED: Git Data ref response; spike 4 verified object.sha, ref
// ----------------------------------------------------------------------------
export const RefResponseSchema = z
  .object({
    ref: z.string().optional(),
    object: z
      .object({
        sha: z.string().min(1),
      })
      .passthrough(),
  })
  .passthrough();

export type RefResponse = z.infer<typeof RefResponseSchema>;

// ----------------------------------------------------------------------------
// 7. Commit Response (GET/POST /repos/{owner}/{repo}/git/commits)
// UNVERIFIED: Git Data commit response; spike 4 verified sha, tree.sha, html_url
// ----------------------------------------------------------------------------
export const CommitResponseSchema = z
  .object({
    sha: z.string().min(1),
    tree: z
      .object({
        sha: z.string().min(1),
      })
      .passthrough(),
    html_url: z.string().optional(),
  })
  .passthrough();

export type CommitResponse = z.infer<typeof CommitResponseSchema>;

// ----------------------------------------------------------------------------
// 8. Tree Response (POST /repos/{owner}/{repo}/git/trees)
// UNVERIFIED: Git Data tree response; spike 4 verified sha
// ----------------------------------------------------------------------------
export const TreeResponseSchema = z
  .object({
    sha: z.string().min(1),
  })
  .passthrough();

export type TreeResponse = z.infer<typeof TreeResponseSchema>;

// ----------------------------------------------------------------------------
// 9. File Content Response (GET /repos/{owner}/{repo}/contents/{path})
// UNVERIFIED: Contents API response; spike 4 verified name, path, content, encoding
// ----------------------------------------------------------------------------
export const ContentResponseSchema = z
  .object({
    name: z.string().optional(),
    path: z.string().optional(),
    sha: z.string().optional(),
    content: z.string().optional(),
    encoding: z.string().optional(),
    type: z.string().optional(),
  })
  .passthrough();

export type ContentResponse = z.infer<typeof ContentResponseSchema>;

// ----------------------------------------------------------------------------
// 10. Directory Listing Response (GET /repos/{owner}/{repo}/contents/{folder})
// UNVERIFIED: Directory contents array
// ----------------------------------------------------------------------------
export const DirectoryContentResponseSchema = z.array(
  z
    .object({
      name: z.string(),
      path: z.string().optional(),
      type: z.string().optional(),
    })
    .passthrough()
);

export type DirectoryContentResponse = z.infer<typeof DirectoryContentResponseSchema>;

// ----------------------------------------------------------------------------
// 11. Folder Check Response Schema (directory listing or single file content)
// ----------------------------------------------------------------------------
export const FolderContentResponseSchema = z.union([
  DirectoryContentResponseSchema,
  ContentResponseSchema,
]);

export type FolderContentResponse = z.infer<typeof FolderContentResponseSchema>;

// ----------------------------------------------------------------------------
// 12. Create / Update File Response (PUT /repos/{owner}/{repo}/contents/{path})
// ----------------------------------------------------------------------------
export const CreateUpdateFileResponseSchema = z
  .object({
    content: z
      .object({
        name: z.string().optional(),
        path: z.string().optional(),
        sha: z.string().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
    commit: z
      .object({
        sha: z.string().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export type CreateUpdateFileResponse = z.infer<typeof CreateUpdateFileResponseSchema>;

// ----------------------------------------------------------------------------
// 13. Empty Body / Fallback Schema (204 No Content, DELETE, etc.)
// ----------------------------------------------------------------------------
export const EmptyBodySchema = z.union([
  z.record(z.string(), z.unknown()),
  z.array(z.unknown()),
  z.null(),
  z.undefined(),
  z.void(),
]);

export type EmptyBody = z.infer<typeof EmptyBodySchema>;

export const RepositoryValidationErrorSchema = z.object({
  errors: z
    .array(
      z.object({
        field: z.string().optional(),
        code: z.string().optional(),
        message: z.string().optional(),
      })
    )
    .optional(),
});

export const CompleteTreeSchema = z.object({
  truncated: z.literal(false),
  tree: z.array(z.object({ path: z.string().min(1), type: z.enum(['blob', 'tree', 'commit']) })),
});
