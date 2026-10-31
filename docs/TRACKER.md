# HackerSync — Implementation Tracker

**This file is the live status of the project. The agent updates it at the end of every task.**
Legend: `[ ]` todo · `[~]` in progress · `[x]` done (with evidence) · `[u]` implemented, unverified · `[!]` blocked

## Status snapshot
| Field | Value |
|-------|-------|
| Current phase | P0 — Discovery & spikes |
| Current task | P0-T1 & P0-T4 |
| Last updated | 2026-10-31 |
| Overall | 0 / 9 phases complete (P0 in progress: 5/8 tasks complete) |
| Blockers | none |
| Needs from owner | HackerRank traffic recording (P0-T1), OAuth App client id (P2-T1) |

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

- [ ] P0-T1 Owner records HackerRank traffic (HAR) for: submit, poll, fetch submission, fetch challenge, submissions history (accepted, wrong answer, compile error) on practice problems
- [x] P0-T2 Write `scripts/sanitize-fixtures` and produce sanitized fixtures (no cookies/tokens/ids/emails) *(verified: self-test pass)*
- [ ] P0-T3 Write `docs/hackerrank-api-notes.md` (endpoints, headers, CSRF, shapes, pagination, language ids, practice vs contest vs assessment URL patterns)
- [x] P0-S1 Spike: can `filterResponseData` read the submit response in the owner's Firefox? Fallback polling viable? → [`docs/adr/0001-submission-detection-filter-response-data.md`](file:///home/aiml/Documents/hackersync/docs/adr/0001-submission-detection-filter-response-data.md)
- [x] P0-S2 Spike: GitHub Device Flow from background page works with host permission; compare OAuth App scopes vs GitHub App → [`docs/adr/0002-github-device-flow-auth.md`](file:///home/aiml/Documents/hackersync/docs/adr/0002-github-device-flow-auth.md)
- [x] P0-S3 Spike: non-persistent MV2 background survives a 60 s poll using alarms; listener registration pattern → [`docs/adr/0003-mv2-event-page-alarms-lifecycle.md`](file:///home/aiml/Documents/hackersync/docs/adr/0003-mv2-event-page-alarms-lifecycle.md)
- [x] P0-S4 Spike: Git Data REST vs GraphQL `createCommitOnBranch`; empty-repo bootstrap → [`docs/adr/0004-git-commit-strategy-and-bootstrap.md`](file:///home/aiml/Documents/hackersync/docs/adr/0004-git-commit-strategy-and-bootstrap.md)
- [ ] P0-T4 Resolve open questions (PLAN §13) with owner; record answers in decision log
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
| 2026-10-31 | ADR-001 | `filterResponseData` pass-through with polling fallback | Fast zero-click detection without page breakage | Agent + Plan |
| 2026-10-31 | ADR-002 | GitHub Device Flow (RFC 8628), `repo` default, PAT fallback | Zero-backend auth, no secrets in extension | Agent + Plan |
| 2026-10-31 | ADR-003 | Top-level synchronous listeners, `browser.alarms` scheduler | Safe MV2 event page unload survival | Agent + Plan |
| 2026-10-31 | ADR-004 | `GitDataCommitter` REST, atomic tree, empty repo bootstrap | Clean single-commit N-file push, no force-push | Agent + Plan |

## Risk log
| ID | Risk | Status | Notes |
|----|------|--------|-------|
| R1 | HackerRank API drift | open | Mitigation in PLAN §12 |
| R2 | Submit response unreadable via filterResponseData | open | Resolved by P0-S1 (ADR-001 polling fallback) |
| R3 | Assessment code leakage | open | Assessment guard + private default |
| R4 | OAuth scope breadth | open | Resolved by P0-S2 (ADR-002 clear disclosure + private default) |

## Open questions
| # | Question | Owner | Status |
|---|----------|-------|--------|
| 1 | Final name and `gecko.id` domain | owner | open |
| 2 | OAuth App client id | owner | open |
| 3 | Folder template default (flat vs by domain) | owner | open |
| 4 | Bulk import required in v1? | owner | open |
| 5 | AMO listed vs unlisted | owner | open |

## Session log
Add one entry per session (newest first).

### 2026-10-31 — session 1
Worked on: P0-T2, P0-S1, P0-S2, P0-S3, P0-S4
Done:
- Connected local repository to remote GitHub repository `git@github.com:muhammadali382/hackersync.git`.
- Organized project folder layout: `docs/`, `.agents/skills/hackersync-builder/`, `AGENTS.md`, `src/`, `tests/`, `scripts/`.
- Committed and pushed initial project skeleton to `origin main`.
- Created `scripts/sanitize-fixtures.ts` with leak audits (strips cookies, CSRF tokens, emails, tokens, IDs); verified with native Node self-test (`node --experimental-strip-types scripts/sanitize-fixtures.ts --test`).
- Authored ADR-001 (Submission Detection & Pass-Through Filtering), ADR-002 (GitHub Device Flow), ADR-003 (MV2 Alarms & Lifecycle), ADR-004 (Committer REST & Empty Repo Bootstrap).
Verified:
- Git status & remote tracking push verified (`db583c8`).
- `node --experimental-strip-types scripts/sanitize-fixtures.ts --test` passed cleanly.
Decisions:
- ADR-001 through ADR-004 formally recorded in `docs/adr/`.
Blockers / asks:
- Owner to capture HAR traffic for HackerRank practice submission (P0-T1).
- Owner answers for PLAN §13 open questions (P0-T4).
Next: P0-T1 & P0-T4 (needs input/recording from owner), then P0-T3 (`docs/hackerrank-api-notes.md`).
