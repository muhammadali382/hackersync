# ADR-002: GitHub Device Flow Authentication & Scope Strategy

- **Status:** accepted (repo scope deferred to P2-T9; GitHub App comparison deferred to P7)
- **Date:** 2026-10-31
- **Verified Date:** 2026-11-03 (Firefox 158.0.1, spike-test profile)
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

4. **UI Presentation in Full Tab (Onboarding / Options):**
   - The device-code presentation screen must be a **full browser tab** (e.g., within onboarding or options), NOT a browser action popup.
   - In Firefox, a browser action popup closes automatically as soon as the user switches away or clicks the GitHub activation tab (`https://github.com/login/device`). While background polling continues via `browser.alarms`, presenting the flow in a full tab provides persistent UI continuity and prevents user disorientation.

5. **Credential Hygiene (Ephemeral Device Code):**
   - The temporary `device_code` must be permanently deleted from `browser.storage.local` when the flow reaches any terminal state (`authorized`, `expired`, `denied`, or `error`). It must never linger in storage once authorization resolves or terminates.

6. **GitHub App Comparison Deferred:**
   - GitHub App (fine-grained Contents read/write) comparison deferred to P7.

## Verification & Empirical Evidence (Spike 2)

- **Environment:** Firefox 158.0.1 (spike-test profile).
- **Archived prototype:** [`spikes/s2-github-device-flow/`](https://github.com/muhammadali382/hackersync/tree/f940a4ac43aea41d25e2b07697eb74910a4b2d37/spikes/s2-github-device-flow)
- **Observed Results:**
  1. **Device Flow Execution:** Successfully initiated from background event page and approved by owner on `github.com`.
  2. **Scope Tested:** `read:user`.
  3. **Token Storage:** Token stored in `browser.storage.local` (never logged, printed, or exposed to UI).
  4. **Token Expiry Attributes:** No `expires_in` and no `refresh_token` returned by GitHub (confirming "Expire user access tokens" is OFF).
  5. **API Verification:** `GET https://api.github.com/user` returned HTTP 200 with user profile and rate-limit headers.
  6. **Alarm Polling:** Polling via `browser.alarms` worked reliably after switching from in-memory timers, surviving popup closure.
  7. **Repo Scope:** S4 tested committing using a fine-grained PAT; verification that an OAuth Device Flow token with the narrowest scope can commit to a private repo is deferred to P2-T9 (repo scope: verify in P2-T9).
  8. **GitHub App Comparison:** GitHub App (fine-grained Contents read/write) comparison deferred to P7.

## Phase 2 Implementation Details

- **Device Flow Client:** Implemented in `src/adapters/github/auth.ts` (`GitHubAuthClient`) covering RFC 8628 `/login/device/code` and `/login/oauth/access_token` with typed parsing and error mapping (`authorization_pending`, `slow_down`, `expired_token`, `access_denied`).
- **Alarm-Driven Coordinator:** Implemented in `src/background/auth-flow.ts` (`GitHubAuthFlowCoordinator`) using `alarmsPort` (`github_auth_poll`) at GitHub's required polling interval, respecting the +5-second slowdown interval extension when `slow_down` is returned.
- **Ephemeral Storage Hygiene:** The temporary `deviceCode` is permanently removed from `storagePort` immediately when the flow reaches any terminal state (`success`, `expired`, `denied`, `error`, `cancelled`).
- **Token Expiry Policy:** Tracked under Risk R9. GitHub OAuth tokens created with token expiration disabled remain valid indefinitely unless revoked. If a token is revoked or expires, `api.ts` maps HTTP 401 to `ErrorCode.GITHUB_UNAUTHORIZED`, prompting re-authentication.
- **Manual Smoke Verification:** Runbook documented in `docs/P2-GATE-CHECKLIST.md` and deferred to owner smoke testing (P2-T9).

## Consequences

- **Pros:**
  - Zero backend: the extension is 100% client-side and open-source.
  - Smooth user experience: no copy-pasting tokens or redirect callback servers.
  - Respects GitHub's rate limits and slow-down signals.
- **Cons:**
  - Standard OAuth `repo` scope is account-wide. We mitigate this with strong path-safety assertions (`committer.ts` only writes to D15-allowlisted problem paths: `<slug>/Solution.<ext>` and `<slug>/README.md`, or under `<name_dir>/` if configured; never touches dot-directories or root `README.md`), private default, and clear user documentation.
