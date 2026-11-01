# HackerSync — Implementation Tracker

**This file is the live status of the project. The agent updates it at the end of every task.**
Legend: `[ ]` todo · `[~]` in progress · `[x]` done (with evidence) · `[u]` implemented, unverified · `[!]` blocked

## Status snapshot
| Field | Value |
|-------|-------|
| Current phase | P0 — Discovery & spikes |
| Current task | P0-S1..P0-S4 (Spikes S1–S4 verification) |
| Last updated | 2026-11-01 |
| Overall | 0 / 9 phases complete (P0 in progress) |
| Blockers | none |
| Needs from owner | none |

## Phase overview
| Phase | Name | Status | Gate verified |
|-------|------|--------|---------------|
| P0 | Discovery & spikes | in progress | no |
| P1 | Scaffold & tooling | not started | no |
| P2 | GitHub integration | not started | no |
| P3 | HackerRank adapter | not started | no |
| P4 | Sync pipeline | not started | no |
| P5 | React UI | not started | no |
| P6 | Bulk import | not started | no |
| P7 | Hardening | not started | no |
| P8 | Release | not started | no |
| P9 | Post-v1 backlog | parked | — |

---

## P0 — Discovery & spikes
**Goal:** replace every assumption with evidence. **Gate:** `hackerrank-api-notes.md` complete, sanitized fixtures saved, spikes S1–S4 each concluded with an ADR.

- [x] P0-T1 Owner records HackerRank traffic (HAR) for: submit, poll, fetch submission, fetch challenge, submissions history (accepted, wrong answer, compile error) on practice problems *(evidence: 7 HAR recordings captured in `private/` covering submit, polling, challenge HTML initial state, global history, compile error, timeout, runtime error, partial score, and multiple languages)*
- [x] P0-T2 Write `scripts/sanitize-fixtures` and produce sanitized fixtures (no cookies/tokens/ids/emails) *(evidence: 11 fixtures generated in `tests/fixtures/hackerrank/`; `scripts/test-fixture-equivalence.ts` verified 0 key diffs across 574 keys; `scripts/test-identity-leak.ts` and `scripts/test-fixture-security.ts` passed with 0 leaks)*
- [x] P0-T3 Write `docs/hackerrank-api-notes.md` (endpoints, headers, CSRF, shapes, pagination, language ids, practice vs contest vs assessment URL patterns) *(evidence: `docs/hackerrank-api-notes.md` complete based on all 7 HARs, with verdict matrix, embedded HTML parsing mandate, and section 8 Still UNKNOWN boundaries)*
- [ ] P0-S1 Spike: can `filterResponseData` read the submit response in the owner's Firefox? Fallback polling viable? → [`docs/adr/0001-submission-detection-filter-response-data.md`](file:///home/aiml/Documents/hackersync/docs/adr/0001-submission-detection-filter-response-data.md) *(status: proposed, unverified)*
- [ ] P0-S2 Spike: GitHub Device Flow from background page works with host permission; compare OAuth App scopes vs GitHub App → [`docs/adr/0002-github-device-flow-auth.md`](file:///home/aiml/Documents/hackersync/docs/adr/0002-github-device-flow-auth.md) *(status: proposed, unverified)*
- [ ] P0-S3 Spike: non-persistent MV2 background survives a 60 s poll using alarms; listener registration pattern → [`docs/adr/0003-mv2-event-page-alarms-lifecycle.md`](file:///home/aiml/Documents/hackersync/docs/adr/0003-mv2-event-page-alarms-lifecycle.md) *(status: proposed, unverified)*
- [ ] P0-S4 Spike: Git Data REST vs GraphQL `createCommitOnBranch`; empty-repo bootstrap → [`docs/adr/0004-git-commit-strategy-and-bootstrap.md`](file:///home/aiml/Documents/hackersync/docs/adr/0004-git-commit-strategy-and-bootstrap.md) *(status: proposed, unverified)*
- [x] P0-T4 Resolve open questions (PLAN §13) with owner; record answers in decision log
- [ ] **P0 gate verified** (evidence: …)

## P1 — Scaffold & tooling
**Gate:** `web-ext lint` clean, loads in Firefox, CI green, import-boundary lint active.

- [ ] P1-T1 Init repo: package.json, TypeScript strict, ESLint + Prettier, Vitest, lockfile
- [ ] P1-T2 Vite multi-entry build (background, content, popup, options, onboarding) + `src/manifest.ts` generator
- [ ] P1-T3 Folder skeleton per PLAN §9; ESLint import-boundary rules (core ← adapters ← background; ui limited)
- [ ] P1-T4 `platform/` ports with in-memory fakes for tests (storage, alarms, notifications, messaging, badge)
- [ ] P1-T5 Redacting logger + diagnostics ring buffer, with unit tests
- [ ] P1-T6 Typed message contracts (`shared/messages.ts`) validated with zod
- [ ] P1-T7 `web-ext run` / `web-ext lint` scripts; empty add-on loads; popup placeholder renders
- [ ] P1-T8 CI workflow (typecheck, lint, tests, build, web-ext lint, secret scan, audit)
- [ ] P1-T9 Tailwind + design tokens (light/dark, focus ring, spacing) + base components
- [ ] **P1 gate verified**

## P2 — GitHub integration
**Gate:** integration tests green vs mock GitHub; manual push to a throwaway repo succeeds.

- [ ] P2-T1 Owner registers GitHub OAuth App (Device Flow enabled) and supplies client id
- [ ] P2-T2 `adapters/github/auth.ts` device flow (pending, slow_down, expired, denied) + tests
- [ ] P2-T3 `api.ts` typed REST client with rate-limit/`Retry-After` handling + error mapping
- [ ] P2-T4 Repo ops: list, create (private default), verify push permission, default branch
- [ ] P2-T5 `Committer` interface + `GitDataCommitter` (one commit, N files, `force:false`, ref-race retry) + tests
- [ ] P2-T6 Empty-repo bootstrap + tests
- [ ] P2-T7 Path-safety assertion (only under `<name_dir>/`) in pathing and committer + tests
- [ ] P2-T8 Mock GitHub server for integration/e2e
- [ ] P2-T9 Manual smoke: connect, create private repo, push two files in one commit
- [ ] **P2 gate verified**

## P3 — HackerRank adapter
**Gate:** contract tests green on fixtures; manual run detects a real accepted submission.

- [ ] P3-T1 zod schemas per endpoint from P0 notes; drift → `ADAPTER_SCHEMA_MISMATCH`
- [ ] P3-T2 `client.ts` (cookies, rate limit, 401 → `NEEDS_HR_LOGIN`) + tests on fixtures
- [ ] P3-T3 `detect.ts`: webRequest + `filterResponseData` pass-through detection + tests (byte-identical pass-through)
- [ ] P3-T4 Fallback detection by polling submissions list
- [ ] P3-T5 Verdict polling with backoff and total cap
- [ ] P3-T6 `normalize.ts` → core domain types; language map from real ids
- [ ] P3-T7 Assessment guard classification + fail-closed tests
- [ ] P3-T8 Mock HackerRank server for e2e
- [ ] P3-T9 Manual smoke: real accepted submission detected and normalized (no push yet)
- [ ] **P3 gate verified**

## P4 — Sync pipeline
**Gate:** core coverage ≥ 90%; kill-background and offline tests pass; mock end-to-end green.

- [ ] P4-T1 `core/pathing.ts`, `languages.ts`, `hash.ts` + tests
- [ ] P4-T2 `core/readme.ts` (deterministic, statement gating) + HTML→Markdown with sanitization + tests
- [ ] P4-T3 `core/jobs.ts` state machine reducer + `retry.ts` + tests
- [ ] P4-T4 Orchestrator using ports; persist-before-side-effect; idempotent steps
- [ ] P4-T5 Scheduler (alarms) for polling and retry; push lock
- [ ] P4-T6 Dedupe index + remote blob-SHA reconciliation
- [ ] P4-T7 Notifications, badge, history updates
- [ ] P4-T8 Integration tests: all cases in QUALITY §2 "Pipeline"
- [ ] P4-T9 Manual smoke items 1–8 (QUALITY §6)
- [ ] **P4 gate verified**

## P5 — React UI
**Gate:** component tests + axe pass; all states designed; usability walkthrough done.

- [ ] P5-T1 Shared components: Button, Card, Stepper, Toast, Banner, Skeleton, EmptyState, Dialog (a11y-first)
- [ ] P5-T2 State hooks over storage + typed messaging
- [ ] P5-T3 Onboarding steps 1–4 incl. device-code screen, repo picker/creator, folder preview
- [ ] P5-T4 Popup (all states, last-5 list, pause, sync/import entry)
- [ ] P5-T5 Options (account, repo, output templates with live preview, behavior, advanced, about)
- [ ] P5-T6 In-page toast (Shadow DOM, `aria-live`, no focus steal)
- [ ] P5-T7 Error/attention banners mapped to taxonomy with actions
- [ ] P5-T8 Component tests for every state + axe checks + keyboard walkthrough
- [ ] P5-T9 Visual QA: light/dark, 200% zoom, reduced motion
- [ ] **P5 gate verified**

## P6 — Bulk import
**Gate:** import of 100+ mock solutions batches correctly and resumes after kill.

- [ ] P6-T1 History listing + pagination in adapter (from P0 notes)
- [ ] P6-T2 Planner: dedupe against synced index, batch ≤25 problems/commit
- [ ] P6-T3 Throttled executor with pause/cancel, resumable cursor
- [ ] P6-T4 Import UI: scan summary → confirm → progress → results → retry failed
- [ ] P6-T5 Tests: 250 items, kill mid-import, partial failure
- [ ] P6-T6 Manual smoke item 10
- [ ] **P6 gate verified**

## P7 — Hardening
**Gate:** security checklist signed off; no secrets in logs; budgets met.

- [ ] P7-T1 Security review against QUALITY §4.1 (permissions, messages, CSP, sanitization)
- [ ] P7-T2 Secret/PII leakage tests (logs, diagnostics, fixtures)
- [ ] P7-T3 Performance budgets measured (bundle sizes, popup open time)
- [ ] P7-T4 Firefox e2e suite against mock servers (nightly)
- [ ] P7-T5 Storage migration framework + tests
- [ ] P7-T6 Failure injection pass (offline, 401, 403 rate limit, 5xx, corrupted storage)
- [ ] P7-T7 Dependency audit, license notices
- [ ] P7-T8 Full manual smoke checklist on release Firefox
- [ ] **P7 gate verified**

## P8 — Release
**Gate:** signed XPI installs on release Firefox; docs/privacy published.

- [ ] P8-T1 Final name/icon check (no HackerRank trademark), `gecko.id`, `data_collection_permissions` verified against current docs
- [ ] P8-T2 README, PRIVACY.md, CHANGELOG, THIRD_PARTY_NOTICES, listing copy (states unofficial + non-public endpoints)
- [ ] P8-T3 Screenshots and short demo
- [ ] P8-T4 `web-ext sign` (listed or unlisted per owner), install test on a clean profile
- [ ] P8-T5 Version tag, release notes, known issues
- [ ] **P8 gate verified**

## P9 — Post-v1 backlog (parked)
Stats/streak page · folder grouping by domain · multi-repo · other platforms · GitHub App migration · Chrome build · MV3 migration · preserve user README edits.

---

## Decision log
| Date | ID | Decision | Why | Decided by |
|------|----|----------|-----|-----------|
| 2026-10-31 | ADR-001 | `filterResponseData` pass-through with polling fallback | Fast zero-click detection without page breakage | Proposed (unverified) |
| 2026-10-31 | ADR-002 | GitHub Device Flow (RFC 8628), `repo` default, PAT fallback | Zero-backend auth, no secrets in extension | Proposed (unverified) |
| 2026-10-31 | ADR-003 | Top-level synchronous listeners, `browser.alarms` scheduler | Safe MV2 event page unload survival | Proposed (unverified) |
| 2026-10-31 | ADR-004 | `GitDataCommitter` REST, atomic tree, empty repo bootstrap | Clean single-commit N-file push, no force-push | Proposed (unverified) |
| 2026-10-31 | D11 | Flat folder layout default: `<name_dir>/<slug>/` | Cleanest directory structure per problem | Owner |
| 2026-10-31 | D12 | Extension ID: `hackersync@muhammadali.dev` | Unique Gecko WebExtension ID for developer | Owner |
| 2026-10-31 | D13 | Bulk import of past solutions remains in v1 | Full backfill capability from first release | Owner |
| 2026-11-01 | D14 | Reject tsx external package dependency for repository scripts; use Node 22 native `--experimental-strip-types` | Zero extra runtime dependencies or unapproved package downloads | Agent / Owner |

## Risk log
| ID | Risk | Status | Notes |
|----|------|--------|-------|
| R1 | HackerRank API drift | open | Mitigation in PLAN §12 |
| R2 | Submit response unreadable via filterResponseData | open | Covered by P0-S1 (ADR-001 polling fallback proposed) |
| R3 | Assessment code leakage | open | Assessment guard + private default |
| R4 | OAuth scope breadth | open | Covered by P0-S2 (ADR-002 clear disclosure + private default) |

## Open questions
| # | Question | Owner | Status |
|---|----------|-------|--------|
| 1 | Final name and `gecko.id` domain | owner | closed (`hackersync@muhammadali.dev`) |
| 2 | OAuth App client id | owner | open (needed in P2-T1) |
| 3 | Folder template default (flat vs by domain) | owner | closed (flat `{slug}`) |
| 4 | Bulk import required in v1? | owner | closed (yes, in v1) |
| 5 | AMO listed vs unlisted | owner | open (needed in P8) |

## Session log
Add one entry per session (newest first).

### 2026-11-01 — session 3
Worked on: P0-T1, P0-T2, P0-T3 completion, sanitizer extension, identity leak test, CI security test
Done:
- Analyzed all 7 recorded HARs in `private/` covering submission verdicts (Accepted, Wrong Answer, Compilation error, Timeout, Runtime Error, Partial score), challenge details HTML, global submissions history, and multiple languages (`pypy3`, `cpp`, `cpp14`, `cpp20`).
- Extended `scripts/sanitize-fixtures.ts` to generate all 11 fixtures across all HAR files preserving 100% of key sets and value types (0 missing keys, 0 extra keys) with neutral solution code and neutral statement placeholders.
- Created `scripts/test-identity-leak.ts` to extract raw identity attributes from local HARs (display name, first/last name, email, avatar/profile URLs, rank, points, username/user ID matches, tokens) and assert zero leaks across `tests/fixtures/` and `docs/`, printing hashes/counts only and skipping cleanly when `private/` is absent.
- Created `scripts/test-fixture-security.ts` for CI-safe secret pattern audits over committed files.
- Documented challenge details delivery mechanism (embedded in page HTML script index 8, content-based parsing mandate) and Section 8 "Still UNKNOWN" fail-closed boundaries in `docs/hackerrank-api-notes.md`.
- Recorded Decision D14 rejecting external `tsx` download in favor of Node 22 native `--experimental-strip-types`.
Verified:
- `scripts/test-fixture-equivalence.ts` passed: 11 fixtures, 574 keys, 0 diffs.
- `scripts/test-identity-leak.ts` passed: 0 leaks detected.
- `scripts/test-fixture-security.ts` passed: 23 files scanned, 0 violations.
- `git status` confirmed `private/` and `*.har` are strictly untracked.
Decisions:
- D14 recorded. P0-T1, P0-T2, and P0-T3 marked done with evidence. Spikes S1–S4 remain open.
Next: Execute Phase 0 spikes S1–S4 / proceed to Phase 1 scaffold.

### 2026-10-31 — session 2
Worked on: .gitignore hardening, P0-T1, P0-T2, P0-T3, P0-T4
Done:
- Added `*.har` and `private/` to `.gitignore` and committed immediately before touching any data.
- Read and internalized `docs/hackerrank-api-notes.md`. Noted strict UNKNOWN boundaries (no guessing undocumented endpoints).
- Refined `scripts/sanitize-fixtures.ts` to filter exclusively relevant HackerRank challenge submission REST calls, stripping all cookies, CSRF tokens, user IDs, emails, IP addresses, tracking headers, and replacing user solution code with neutral safe code.
- Sanitized `private/raw-traffic.har` producing 4 clean fixtures in `tests/fixtures/hackerrank/` (`submission-submit.json`, `submission-wrong-answer.json`, `submission-accepted.json`, `submissions-list.json`).
- Verified zero secret leaks across all fixtures using automated regex security audits.
- Relabeled ADRs 0001–0004 as "proposed, unverified" and kept spikes S1–S4 open in `docs/TRACKER.md`.
- Recorded Owner decisions D11 (flat folder layout), D12 (extension id `hackersync@muhammadali.dev`), and D13 (bulk import in v1).
Verified:
- `.gitignore` committed and pushed (`d5209f1`).
- Python leak verification audit confirmed 0 violations across all generated fixtures.
- `docs/adr/0001` through `0004` status updated to `proposed, unverified`.
- P0-T2 fixtures and equivalence suite committed and pushed to GitHub main (`872b3c0`).
Decisions:
- D11, D12, D13 recorded. ADRs 0001-0004 remain open spikes pending empirical verification.
Next: Initialize Phase 1 tooling (P1-T1: package.json, TypeScript strict, ESLint, Prettier, Vitest) and await remaining P0-T1 recordings.
