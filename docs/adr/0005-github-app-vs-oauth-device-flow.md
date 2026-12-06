# ADR-0005: GitHub App vs OAuth App Device Flow (P7-T9)

- **Status:** Accepted for v1 (keep OAuth App Device Flow; revisit GitHub App in P9)
- **Date:** 2026-12-05
- **Context:** Deferred from P0-S2 / `PLAN.md` §7 / `TRACKER.md` P7-T9.

## Problem

HackerSync currently authenticates users via GitHub **OAuth App Device Flow** (`ADR-0002`, `repo` or `public_repo` scope). An OAuth App token grants access to *all* repositories accessible to the user at that scope level, whereas a **GitHub App** can request fine-grained `Contents: Read & Write` permissions scoped to specific repositories.

## Comparison

| Dimension | OAuth App Device Flow (Current) | GitHub App (User-to-Server + Installation) |
| :--- | :--- | :--- |
| **Token Scope** | `repo` (all private+public) or `public_repo` | Fine-grained `Contents: Read & Write` + `Metadata: Read` |
| **Repo Selection** | Any user repo immediately after login | Requires separate GitHub App **installation** onto selected repos (extra browser flow + repo management) |
| **Creating New Repos** | Supported (`POST /user/repos`) | **Not supported** via `Contents` permission alone; requires `Administration` or OAuth-style repo scope, and new repos must be added to the installation |
| **Public Extension Client Secret** | None required for Device Flow (`client_id` only) | Device Flow is supported for GitHub Apps too, with expiring 8-hour user tokens + refresh tokens requiring background refresh handling |
| **UX Friction** | 1-step device code entry | 2-step: install App on repos + authorize user token |

## Decision

Keep **OAuth App Device Flow** for **v1.0**:
1. Zero-backend browser extensions benefit from the single-step Device Flow without managing GitHub App installation webhooks or forcing users to re-configure repository installations when creating a new `hackerrank-solutions` repository.
2. Users are explicitly informed of the `repo` / `public_repo` scope trade-off in Onboarding and Options, and can choose `public_repo` if they only want public repositories accessible.
3. Revisit **GitHub App migration** in **P9 (Post-v1)** if users request single-repository installation scoping.
