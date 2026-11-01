# ADR-002: GitHub Device Flow Authentication & Scope Strategy

- **Status:** proposed, unverified
- **Date:** 2026-10-31
- **Task:** P0-S2

## Context
HackerSync needs to authenticate the user to GitHub and obtain an access token to commit files directly from the browser extension without relying on any hosted backend server (PLAN §1 Goal G3).

We evaluated two authentication mechanisms:
1. **GitHub OAuth App with Device Authorization Grant (RFC 8628)**
2. **GitHub App (User-to-Server Token via OAuth Web Flow)**
3. **Personal Access Token (PAT) manual entry**

We also evaluated scope breadth (`repo` vs `public_repo` vs fine-grained permissions).

## Decision

1. **Adopt GitHub OAuth App Device Flow (RFC 8628) as the primary authentication flow:**
   - The extension requests a device code directly from `https://github.com/login/device/code` using `client_id` and the requested scope.
   - The user is presented with an 8-character `user_code` and a button to open `https://github.com/login/device`.
   - The background script polls `https://github.com/login/oauth/access_token` at the mandated `interval` (handling `authorization_pending`, `slow_down` [+5s], `expired_token`, and `access_denied`).
   - Host permission `"https://github.com/*"` in the manifest permits the background script to make these requests without CORS restrictions.
   - No client secret is required or embedded in the extension.

2. **Scope Strategy:**
   - Default to `repo` scope to enable creating and pushing to private repositories (matching the private-by-default guardrail in QUALITY §4.2).
   - If the user explicitly selects or creates a public repository during onboarding, the extension can request `public_repo` scope instead, minimizing granted privileges.
   - The onboarding UI must explicitly inform the user that `repo` access is used solely to commit solutions to the single configured HackerSync repository.

3. **Fallback Authentication:**
   - Provide a secondary "Manual Token Entry" option in Settings for users with fine-grained personal access tokens (scoped strictly to Contents: Read & Write on a single repository).

## Consequences

- **Pros:**
  - Zero backend: the extension is 100% client-side and open-source.
  - Smooth user experience: no copy-pasting tokens or redirect callback servers.
  - Respects GitHub's rate limits and slow-down signals.
- **Cons:**
  - Standard OAuth `repo` scope is account-wide. We mitigate this with strong path-safety assertions (`committer.ts` only writes to `<name_dir>/`), private default, and clear user documentation.
