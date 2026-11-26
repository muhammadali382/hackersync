# HackerSync — Implementation Tracker

**This file is the live status of the project. The agent updates it at the end of every task.**
Legend: `[ ]` todo · `[~]` in progress · `[x]` done (with evidence) · `[u]` implemented, unverified · `[!]` blocked

## Status snapshot
| Field | Value |
|-------|-------|
| Current phase | P4 — Sync pipeline (P4-T1..P4-T8 done; P4-T9 manual smoke deferred) |
| Current task | P4 gate prep complete; ready for Phase 5 (Bulk import) or owner manual smoke pass |
| Last updated | 2026-11-25 |
| Overall | P0 verified; P1, P2, P3 & P4 automated implementations complete; awaiting owner manual smoke checks when ready |
| Blockers | none |
| Needs from owner | Run P1/P2/P3/P4 manual Firefox smoke checks when ready; push to trigger CI |

## Phase overview
| Phase | Name | Status | Gate verified |
|-------|------|--------|---------------|
| P0 | Discovery & spikes | done | yes (with S1 and S2 caveats) |
| P1 | Scaffold & tooling | implementation done | unverified (manual check pending) |
| P2 | GitHub integration | implementation done | unverified (manual smoke pending) |
| P3 | HackerRank adapter | implementation done | unverified (manual P3-T9 pending) |
| P4 | Sync pipeline | implementation done | unverified (manual P4-T9 pending) |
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
- [x] P0-S1 Spike: can `filterResponseData` read the submit response in the owner's Firefox? Fallback polling viable? → [`docs/adr/0001-submission-detection-filter-response-data.md`](file:///home/aiml/Documents/hackersync/docs/adr/0001-submission-detection-filter-response-data.md) *(status: concluded as accepted with caveat; evidence: Firefox 158.0.1, spike-test profile; submit stream captured: id, slug "py-hello-world", contest "master", status "Processing"; cookie-only GET on single submission returned HTTP 200 with verdict without CSRF header; cookie-only GET on global history returned HTTP 200 with 5 items out of 188 total; decode path: not recorded; HackerRank page behaved normally after submitting: not recorded; mandatory byte-identical pass-through test added to P3-T3 and manual check to P3-T9)*
- [x] P0-S2 Spike: GitHub Device Flow from background page works with host permission; compare OAuth App scopes vs GitHub App → [`docs/adr/0002-github-device-flow-auth.md`](file:///home/aiml/Documents/hackersync/docs/adr/0002-github-device-flow-auth.md) *(status: concluded as accepted, repo scope deferred to P2-T9; GitHub App (fine-grained Contents read/write) comparison deferred to P7; evidence: Device Flow verified with read:user on Firefox 158.0.1, spike-test profile; token stored in storage.local; no expires_in, no refresh_token; GET /user returned 200; polling by browser.alarms worked after timer fix; repo scope deferred to P2-T9)*
- [x] P0-S3 Spike: non-persistent MV2 background survives a 60 s poll using alarms; listener registration pattern → [`docs/adr/0003-mv2-event-page-alarms-lifecycle.md`](file:///home/aiml/Documents/hackersync/docs/adr/0003-mv2-event-page-alarms-lifecycle.md) *(evidence: verified on Firefox 158.0.1 via `spikes/s3-mv2-event-page-alarms`; alarm fired, job resumed from `storage.local`, session IDs differed, boot count increased by 1 between before and after test with final value 12 after repeated testing; popup closed before alarm: not confirmed; background script terminated manually, or stopped by itself: not confirmed; Inspect clicked: not confirmed)*
- [x] P0-S4 Spike: Git Data REST vs GraphQL `createCommitOnBranch`; empty-repo bootstrap → [`docs/adr/0004-git-commit-strategy-and-bootstrap.md`](file:///home/aiml/Documents/hackersync/docs/adr/0004-git-commit-strategy-and-bootstrap.md) *(status: concluded; evidence: Firefox 158.0.1, sandbox repo, fine-grained PAT; Step 1 bootstrap OK, Step 2 repeated OK with tree-level empty-commit finding; Step 3 GraphQL OK right after Step 2 with cache: 'no-store'; cache explanation supported by rerun, not isolated; REST committer selected for v1, GraphQL kept as future optimization)*
- [x] P0-T4 Resolve open questions (PLAN §13) with owner; record answers in decision log *(note: open question 5 AMO listed vs unlisted remains open until P8)*
- [x] **P0 gate verified** *(with S1 and S2 caveats; evidence: P0 documentation, ADRs 0001-0004, D15 layout, sanitized fixtures, security audit in commit `89e0f06`, throwaway P0 spikes in commit `4d42f6b` pushed to origin/main)*

## P1 — Scaffold & tooling
**Gate:** `web-ext lint` clean, loads in Firefox, CI green, import-boundary lint active.

- [x] P1-T1 Init repo: package.json, TypeScript strict, ESLint + Prettier, Vitest, lockfile *(evidence: commits 44b27a9 and b0d1a3e; package.json configured with strict scripts; tsconfig.json with strict flags; eslint.config.js and .prettierrc active; vitest.config.ts passing smoke test; tsc, eslint, vitest, prettier all clean)*
- [x] P1-T2 Vite multi-entry build (background, content, popup, options, onboarding) + `src/manifest.ts` generator *(verifies build output only; loading in Firefox is P1-T7; committed locally as commit e6be142; evidence: manifest invariant tests passing, build output invariant tests passing, clean npm ci in temp dir, 0 vulnerabilities)*
- [x] P1-T3 Folder skeleton per PLAN §9; ESLint import-boundary rules (core ← adapters ← background; ui limited) *(evidence: commit fd34dcb; 22 boundary tests in tests/unit/import-boundaries.test.ts passing; full layer isolation, noInlineConfig, timer restrictions, and syntax security rules verified)*
- [x] P1-T4 `platform/` ports with in-memory fakes for tests (storage, alarms, notifications, messaging, badge, clock, random) *(evidence: commits `a9437d0` and `94b58f5`; type-only ports in src/shared/ports.ts; real wrappers in src/platform/; in-memory fakes in tests/fakes/; 60 contract & invariant tests in tests/unit/ports-contract.test.ts passing across fakes and real wrappers; invariants verified: storage.local only, 0 storage.sync, 0 console.*, 0 platform timers, top-level synchronous alarmsPort registration in background/index.ts, storage area isolation, and sender validation per QUALITY §4.1)*
- [x] P1-T4b add @types/firefox-webext-browser (types only) via D17, replace the ad-hoc `declare const browser` in src/background/index.ts, ask owner first *(evidence: commit 0d9e5c5; package installed via D17 with --before cutoff; src/platform/browser-types.d.ts deleted; tsconfig types configured; verified clean npm ci in temp dir, npm ls, npm audit --omit=dev, vitest, tsc, eslint)*
- [x] P1-T5 Redacting logger + diagnostics ring buffer, with unit tests *(evidence: commit 6fbd11c; 43 unit tests in tests/unit/logger.test.ts and tests/unit/diagnostics.test.ts passing; all 19 keys and value patterns redacted; 2,000-char pre-regex ReDoS cap verified under 100ms on 5MB strings; key normalization and exact vs substring rules verified including errorCode/statusCode survival; allowed SHA keys survive hex redaction; URL paths preserved while query tokens redacted; try/catch error resilience with [UNSERIALIZABLE] and active path stack DAG cycle detection verified; deep-copy snapshots and export invalid-time guard verified; immediate warn/error persistence and promise-chain write serialization verified; 0 console calls)*
- [x] P1-T6 Typed message contracts (`shared/messages.ts`) validated with zod *(evidence: commit `695a548`; Result<T, E> in shared/result.ts, ErrorCode taxonomy in shared/errors.ts, domain schemas and D15 nameDir validation in shared/domain.ts, versioned envelope and strict schemas for PING, GET_STATUS, GET_SETTINGS, UPDATE_SETTINGS, GET_DIAGNOSTICS in shared/messages.ts, pure background router in background/router.ts, 31 tests in domain.test.ts, messages.test.ts, router.test.ts passing)*
- [x] P1-T7 `web-ext run` / `web-ext lint` scripts; empty add-on loads; popup placeholder renders *(evidence: commit `889c49d`; package.json scripts ext:lint, ext:build, ext:run; popup placeholder in src/ui/popup/index.ts rendering "Background: ok, v0.1.0" using platform messagingPort and strictly textContent; build invariants verified; 3 unit tests in tests/unit/popup.test.ts passing; web-ext lint verified with 0 errors)*
- [x] P1-T8 CI workflow (typecheck, lint, tests, build, web-ext lint, secret scan, audit); commit scripts/check-lockfile-age.mjs (node only, no deps): for each package in package-lock.json read its publish time from the registry, report any newer than the install cutoff and any resolved URL not on registry.npmjs.org; CI runs it on dependency changes; CI runs scripts/test-fixture-structure.ts for fixture schema & metadata validation, while test-fixture-equivalence.ts and test-identity-leak.ts skip cleanly without private/; cleanup: remove unused helper addAlarmListener from alarms.ts once all import-boundary test fixtures migrate to alarmsPort; widen scripts/test-fixture-security.ts to scan src/ and tests/ (not only tests/fixtures, docs, spikes); fake secrets in tests must be built by string concatenation so the scan stays green; decide gitleaks vs the script *(evidence: commits `605def0` and `d3f8313`; .github/workflows/ci.yml with Node 22, checkout fetch-depth 0, and actions pinned to commit SHAs running all 14 QUALITY §7 steps; scripts/check-lockfile-age.mjs verifying lockfile ages >= 14 days and registry origin; wider secret scan across src/, tests/, scripts/, docs/, spikes/; addAlarmListener removed; .gitkeep removed)*
- [ ] **P1 gate verified** *(checks passed: web-ext lint 0 errors, CI workflow committed, import-boundary lint active, 190 passed | 1 skipped in clean archive / 191 passed when private/ present; awaiting owner Firefox manual verification and CI run on push)*

## P2 — GitHub integration
**Gate:** integration tests green vs mock GitHub; manual push to a throwaway repo succeeds.

- [x] P2-T1 Owner registers GitHub OAuth App (Device Flow enabled) and supplies client id *(evidence: client id `Ov23liq07czKZzdMe8yA` provided; configured in `src/shared/constants.ts` in commit `b2ebb43`; Open Question 2 closed)*
- [x] P2-T2 `adapters/github/auth.ts` device flow (pending, slow_down, expired, denied) + tests *(evidence: commit `b2ebb43`; GitHubAuthClient in `src/adapters/github/auth.ts`; GitHubAuthFlowCoordinator in `src/background/auth-flow.ts` with alarmsPort polling, +5s slow_down, and ephemeral deviceCode deletion; 6 tests in `tests/unit/github-auth.test.ts` passing)*
- [x] P2-T3 `api.ts` typed REST client with rate-limit/`Retry-After` handling + error mapping *(evidence: commit `402e62a`; GitHubApiClient in `src/adapters/github/api.ts` with typed requests, rate-limit header parsing, retry-after support, and domain ErrorCode mapping; 11 tests in `tests/unit/github-api.test.ts` passing)*
- [x] P2-T4 Repo ops: list, create (private default), verify push permission, default branch *(evidence: commit `f387666`; `listRepositories`, `createRepository`, `verifyPushPermission`, `getDefaultBranch` in `src/adapters/github/repos.ts`; private-by-default enforced; 7 tests in `tests/unit/github-repos.test.ts` passing)*
- [x] P2-T5 `Committer` interface + `GitDataCommitter` (one commit, N files, `force:false`, ref-race retry) + tests *(evidence: commit `51ee9c1`; Committer port in `src/shared/ports.ts`; GitDataCommitter in `src/adapters/github/committer.ts`; tree-level idempotency returning noop status; ref-race rebase retry up to 3 attempts with `cache: 'no-store'`; 8 tests in `tests/unit/committer.test.ts` passing)*
- [x] P2-T6 Empty-repo bootstrap + tests *(evidence: commit `51ee9c1`; bootstrapEmptyRepo via Contents API PUT `/repos/{owner}/{repo}/contents/README.md` automatically invoked on 404/409 HEAD ref errors; verified in `tests/unit/committer.test.ts`)*
- [x] P2-T7 Path-safety assertion (D15: strictly `<folder>/Solution.<ext>` and `<folder>/README.md`, folder is normalized slug matching `^[a-z0-9][a-z0-9-]*$`, raw slug -> folder name mapping in synced index, normalization collision refusal `COLLISION_SLUG_NORMALIZATION`, `name_dir` segment-by-segment validation max depth 2, `<!-- generated by HackerSync -->` ownership check, negative tests for `.github`, `docs`, `..`, `a/b`, `README.md`, empty, very long, normalization and collision cases) in `core/pathing.ts` and committer + tests *(evidence: commit `d847fb6`; `assertAllowedPath`, `normalizeSlug`, `checkSlugCollision`, `parseAllowedPath` in `src/core/pathing.ts`; dual path safety before network calls; 35 tests in `tests/unit/pathing.test.ts` passing)*
- [x] P2-T8 Mock GitHub server for integration/e2e *(evidence: commit `0dbffc6`; in-memory GitHub server in `tests/mocks/github/index.ts`; 8 tests in `tests/unit/mock-github.test.ts` passing)*
- [ ] P2-T9 Manual smoke: connect via Device Flow, confirm a device-flow token with the narrowest scope can commit to a private repo, create private repo, push two files in one commit *(implemented via dev harness in commit `ddd41c4`; unverified pending owner manual smoke run in Firefox per `docs/P2-GATE-CHECKLIST.md`)*
- [ ] **P2 gate verified** *(UNVERIFIED: automated mock integration, committer, auth, router, and pathing tests all green after Round 0 fixes (`8461744`..`4174e2d`) with 324 passed | 1 skipped in clean archive / 325 passed with private/ across 25 suites; dev smoke harness implemented in options; pending owner manual smoke verification in Firefox per `docs/P2-GATE-CHECKLIST.md`)*

## P3 — HackerRank adapter
**Gate:** contract tests green on fixtures; manual run detects a real accepted submission.

- [x] P3-T1 zod schemas per endpoint from P0 notes; drift → `ADAPTER_SCHEMA_MISMATCH` *(evidence: `src/adapters/hackerrank/schema.ts` with strict schemas for submit POST, single submission GET, per-challenge/global submissions lists, REST & HTML initial-state challenge details, and `parseHackerRankPayload` returning `ADAPTER_SCHEMA_MISMATCH` with endpoint + field paths only and zero partial output; 15 contract & drift tests in `tests/unit/hackerrank-schema.test.ts` plus `zod-config` and `import-boundaries` passing)*
- [x] P3-T1b create a sanitized fixture of GET /rest/contests/master/challenges/{slug}/ (source: history.har #56, caveat R6); decide REST vs HTML-embedded as primary source for challenge details (proposal: REST primary, HTML-embedded fallback, detect script by content) *(evidence: generated `tests/fixtures/hackerrank/challenge-details-rest.json` via `scripts/sanitize-fixtures.ts` from `history.har` entry #56; `test-fixture-structure`, `test-fixture-security`, `test-fixture-equivalence` [12/12 fixtures, 714 keys, 0 diffs], and `test-identity-leak` [0 leaks] all pass; Decision D29 recorded: REST primary, embedded HTML initial-state fallback detecting `<script>` by content)*
- [x] P3-T2 `client.ts` (cookies, rate limit, 401 → `NEEDS_HR_LOGIN`) + tests on fixtures *(evidence: `src/adapters/hackerrank/client.ts` implementing `createHackerRankClient` with `credentials: 'include'`, `cache: 'no-store'`, origin locking, optional ephemeral `x-csrf-token`, concurrency-1 serialization with injected wait spacing, 401/login redirect -> `NEEDS_HR_LOGIN`, 429/403+Retry-After -> `RATE_LIMITED`, 5xx/network -> `NETWORK`, REST primary + content-matched HTML initial-state challenge fallback per D29; 12 unit & fixture tests in `tests/unit/hackerrank-client.test.ts` + typecheck + lint passing)*
- [x] P3-T3 `detect.ts`: webRequest + `filterResponseData` pass-through detection + tests (mandatory byte-identical pass-through test comparing input bytes to output bytes) *(evidence: `WebRequestPort` / `StreamFilterPort` added in `src/shared/ports.ts`; `WebExtWebRequest` implemented in `src/platform/webRequest.ts` + contract tests in `tests/unit/ports-contract.test.ts` and `FakeWebRequest` in `tests/fakes/FakeWebRequest.ts`; `attachSubmissionDetector` in `src/adapters/hackerrank/detect.ts` writes incoming bytes first unchanged, handles multi-chunk UTF-8 & gzip via `DecompressionStream`, disconnects safely on error, emits fallback hints, captures ephemeral CSRF in memory only; 6 pass-through/gzip/error tests in `tests/unit/hackerrank-detect.test.ts` + typecheck + lint passing)*
- [x] P3-T4 Fallback detection by polling submissions list *(evidence: `findFallbackSubmission` and `pollFallbackSubmission` in `src/adapters/hackerrank/detect.ts` matching submissions within timestamp window excluding prior IDs, handling epoch seconds & ISO timestamps, bounded retries/total cap via injected `clock`/`wait`, immediate abort on `NEEDS_HR_LOGIN`/`ADAPTER_SCHEMA_MISMATCH`; 4 fallback tests in `tests/unit/hackerrank-detect.test.ts` + typecheck + lint passing)*
- [x] P3-T5 Verdict polling with backoff and total cap *(evidence: `src/adapters/hackerrank/verdict.ts` implementing `classifySubmissionVerdict` strictly requiring `status === 'Accepted' && solved === 1`, `computeVerdictPollDelayMs` with exponential backoff + jitter + minimum floor + `Retry-After` honoring + remaining deadline cap, `probeSubmissionVerdict`, and bounded `pollVerdict`; 12 unit & fixture-variant tests in `tests/unit/hackerrank-verdict.test.ts` + typecheck + lint passing)*
- [x] P3-T6 `normalize.ts` → core domain types; language map from real ids *(evidence: normalized domain types added in `src/shared/domain.ts`; real fixture-observed HackerRank language IDs (`pypy`, `kotlin`, `php`, `perl`, `haskell`, `clojure`, `scala`, `lua`, `erlang`, `objectivec`, `cobol`) and allowed extensions added to `src/core/languages.ts` with updated `tests/unit/languages.test.ts` and `tests/unit/pathing.test.ts`; `normalizeSubmission`, `normalizeChallenge`, `normalizeSubmissionSummary` implemented in `src/adapters/hackerrank/normalize.ts` with 5 fixture tests in `tests/unit/hackerrank-normalize.test.ts` + pathing + import-boundaries + typecheck + lint passing)*
- [x] P3-T7 Assessment guard classification + fail-closed tests *(evidence: `src/adapters/hackerrank/guard.ts` implementing `classifyHackerRankUrl`, `classifySubmissionContext`, `classifyListItemContext`, and `evaluateAssessmentGuard` enforcing fail-closed `SKIPPED_ASSESSMENT` on non-master contests, non-null company/company_id, custom/is_custom flags, missing fields, and unclassifiable URLs; 26 fail-closed tests in `tests/unit/hackerrank-guard.test.ts` + typecheck + lint passing)*
- [x] P3-T8 Mock HackerRank server for e2e *(evidence: `tests/mocks/hackerrank/index.ts` implementing stateful in-memory HackerRank REST & HTML initial-state server supporting submit POST, step-by-step verdict polling, per-challenge/global list pagination + bulk seeding, REST primary + HTML fallback, auth 401/redirect simulation, 429 Retry-After, and schema drift injection; 4 full end-to-end adapter tests in `tests/unit/mock-hackerrank.test.ts` + typecheck + lint passing)*
- [ ] P3-T9 Manual smoke: real accepted submission detected and normalized (no push yet; includes manual check that HackerRank page behaves normally during a real submission) *(adapter implemented and mock-verified; pending owner manual smoke check in Firefox per `docs/P3-GATE-CHECKLIST.md`)*
- [ ] **P3 gate verified** *(UNVERIFIED: automated contract, pass-through, fallback, verdict, normalization, fail-closed assessment guard, and mock server tests all green; pending owner manual smoke verification P3-T9 in Firefox per `docs/P3-GATE-CHECKLIST.md`)*

## P4 — Sync pipeline
**Gate:** core coverage ≥ 90%; kill-background and offline tests pass; mock end-to-end green.
*(P4: manifest needs the `notifications` permission before the notifications port is used; adding a permission needs owner approval; update manifest tests then)*

- [x] P4-T1 `core/pathing.ts`, `languages.ts`, `hash.ts` + tests (`src/core/pathing.ts`, `src/core/languages.ts`, `src/core/hash.ts`, `tests/unit/hash.test.ts`)
- [x] P4-T2 `core/readme.ts` (deterministic, statement gating) + HTML→Markdown with sanitization + tests (`src/core/readme.ts`, `tests/unit/readme.test.ts`)
- [x] P4-T3 `core/jobs.ts` state machine reducer + `retry.ts` + tests (`src/core/jobs.ts`, `src/core/retry.ts`, `tests/unit/jobs.test.ts`, `tests/unit/retry.test.ts`)
- [x] P4-T4 Orchestrator using ports; persist-before-side-effect; idempotent steps (`src/background/orchestrator.ts`)
- [x] P4-T5 Scheduler (alarms) for polling and retry; push lock (`src/background/scheduler.ts`, `src/background/index.ts`)
- [x] P4-T6 Dedupe index + remote blob-SHA reconciliation (`src/adapters/github/reconcile.ts`, `tests/unit/reconcile.test.ts`)
- [x] P4-T7 Notifications, badge, history updates (`src/background/feedback.ts`, `src/background/history.ts`, `src/manifest.ts`, `tests/unit/manifest.test.ts`; `notifications` permission added per D31)
- [x] P4-T8 Integration tests: all cases in QUALITY §2 "Pipeline" (`tests/integration/sync-pipeline.test.ts` — 10/10 passing)
- [ ] P4-T9 Manual smoke items 1–8 (QUALITY §6) — deferred to owner manual pass (`docs/P4-GATE-CHECKLIST.md`)
- [ ] **P4 gate verified** (`UNVERIFIED`: awaiting P4-T9 manual smoke)

## P5 — React UI
**Gate:** component tests + axe pass; all states designed; usability walkthrough done.

- [ ] P5-T0 Tailwind + design tokens (light/dark, focus ring, spacing) + base components (moved from P1-T9 per D21)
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
- [ ] P7-T9 GitHub App comparison: evaluate GitHub App (fine-grained Contents read/write) vs OAuth App device flow (deferred from P0-S2)
- [ ] P7-T10 Re-verify alarm behavior (sub-minute alarms) in a signed release build; S3 only tested a temporary add-on (Risk R10)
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
| 2026-10-31 | ADR-001 | `filterResponseData` pass-through with polling fallback | Fast zero-click detection without page breakage | Accepted with caveat (Firefox 158.0.1) |
| 2026-10-31 | ADR-002 | GitHub Device Flow (RFC 8628), read:user verified, PAT fallback | Zero-backend auth, full tab onboarding, alarm polling | Accepted (repo scope deferred to P2-T9; GitHub App comparison deferred to P7; Firefox 158.0.1) |
| 2026-10-31 | ADR-003 | Top-level synchronous listeners, `browser.alarms` scheduler, storage.local resumption | Safe MV2 event page unload survival | Verified (Firefox 158.0.1) |
| 2026-10-31 | ADR-004 | GitDataCommitter REST, atomic tree, empty repo bootstrap, cache: 'no-store' | Clean single-commit N-file push, no force-push, cache bypass, tree-level empty-commit prevention | Verified (REST committer selected for v1, GraphQL confirmed as alternative; Firefox 158.0.1) |
| 2026-11-03 | D15 | Problem folders directly at repo root (`<folder>/Solution.<ext>`, `<folder>/README.md`), folder = normalized slug (`^[a-z0-9][a-z0-9-]*$`; non-matching normalized by lowercase, `_` and `.` to `-`, collapse repeats; `raw slug -> folder name` in synced index; reject normalization collisions `COLLISION_SLUG_NORMALIZATION`), `Solution.<ext>` with capital S for all languages, `name_dir` setting (default empty, validated segment-by-segment max depth 2), path allowlist, `<!-- generated by HackerSync -->` first-line README ownership marker, enforced in pathing and committer (replaces D11) | Direct clean repo root layout, Java class Solution compatibility, robust root path safety | Owner |
| 2026-10-31 | D12 | Extension ID: `hackersync@muhammadali.dev` | Unique Gecko WebExtension ID for developer | Owner |
| 2026-10-31 | D13 | Bulk import of past solutions remains in v1 | Full backfill capability from first release | Owner |
| 2026-11-01 | D14 | Reject tsx external package dependency for repository scripts; use Node 22 native `--experimental-strip-types` | Zero extra runtime dependencies or unapproved package downloads | Agent / Owner |
| 2026-11-06 | D16 | TypeScript 6.0.3, not 7, because `typescript-eslint` 8.72.0 allows `typescript: '>=4.8.4 <6.1.0'`; revisit when `typescript-eslint` supports TypeScript 7. Install rule: all packages pinned exactly, `--before` cutoff of 14 days, `--ignore-scripts`. | Peer dependency compatibility with ESLint tooling and supply-chain hardening | Owner |
| 2026-11-11 | D17 | Package addition procedure: `npm install --legacy-peer-deps <pkg>@<exact> --before=<today-minus-14-days> --ignore-scripts` (where cutoff is today minus 14 days, computed at install time) for that command only, never in `.npmrc`. Verification in temp dir: `npm ci --ignore-scripts` without legacy-peer-deps, `npm ls` (no UNMET/invalid), lockfile publish date check, `npm audit --omit=dev`. CI runs `npm ci`, `npm ls`, `npm audit --omit=dev`. | Workaround for npm 10.9.7 Arborist `#loadPeerSet` crash on vitest optional peers during ideal-tree build, while maintaining strict peer checking project-wide and in CI. | Owner |
| 2026-11-20 | D18 | Narrow HackerRank manifest host permission from `*://*.hackerrank.com/*` to `https://www.hackerrank.com/*` in `src/manifest.ts` | Empirical audit of all 78 `/rest/` requests across 7 private HARs (`errors.har`: 22, `history.har`: 28, `other_language.har`: 5, `partial.har`: 5, `problem_page.har`: 2, `raw-traffic.har`: 16) confirmed exclusive use of `www.hackerrank.com` over HTTPS. Zero requests used other subdomains or plain HTTP. Principle of least privilege. | Owner |
| 2026-11-20 | D19 | Type-only domain contracts (`Settings`, `Job`, `SyncRecord`, error codes) live in `src/shared/`; `core/` contains pure logic and imports types from `shared/`; `ui/` imports only `shared/` and `platform/messaging\|storage`. Implementation deferred to P1-T6. | Clean boundary architecture: UI needs shared contracts without depending on business logic in core. | Owner |
| 2026-11-21 | D20 | Batch authorization for remainder of Phase 1 (P1-T5 fixes, P1-T6, P1-T7, P1-T8, P1 gate prep). Local commits permitted without waiting for replies between tasks; pre-approved installs: exact zod (dependencies) and web-ext (devDependencies) under D17 conditions. Suspension ends with final report. | Owner batch authorization prompt 2026-11-21. | Owner |
| 2026-11-21 | D21 | Move P1-T9 (Tailwind + design tokens + base components) to Phase 5 as task P5-T0. Do not install Tailwind in Phase 1. | Keep Phase 1 minimal and focused on core infrastructure and CI tooling; UI styling packages belong in Phase 5 React UI. | Owner |
| 2026-11-21 | D22 | Install zod@4.6.7 (dependencies) via D17 procedure with cutoff 2026-11-07T20:28:12Z executed as `NODE_OPTIONS="--dns-result-order=ipv4first" npm install --legacy-peer-deps zod@4.6.7 --before=2026-11-07T20:28:12Z --ignore-scripts` (task-2351, 2026-11-21T15:33:58-05:00). Clean npm ci without legacy-peer-deps, npm ls (0 unmet peers), npm audit --omit=dev (0 vulnerabilities), check-lockfile-age.mjs verified. Enforce z.config({ jitless: true }) in WebExtension. | Strict runtime validation for IPC message contracts, domain models, and settings. | Owner |
| 2026-11-21 | D23 | Install web-ext@10.8.0 (devDependencies) via D17 procedure with cutoff 2026-11-07T20:54:12Z executed as `NODE_OPTIONS="-r /tmp/force-ipv4.js" npm install --save-dev --legacy-peer-deps web-ext@10.8.0 --before=2026-11-07T20:54:12Z --ignore-scripts` (task-2643, 2026-11-21T15:54:57-05:00). Added 276 packages (<800 limit). Clean npm ci without legacy-peer-deps, npm ls (0 unmet peers), npm audit --omit=dev, check-lockfile-age.mjs verified. | WebExtension linting, building, and running automation. | Owner |
| 2026-11-21 | D24 | Created /tmp/force-ipv4.js (overriding dns.lookup to force opt.family = 4; 8 lines, sha256 02ae75c117589d41f9202ee94f6e9f8e60259f3ec346abd993eac955924f9a0c) created after zod install during task 2388 (2026-11-21T15:36:48-05:00) when npm audit timed out under --dns-result-order=ipv4first; invoked via NODE_OPTIONS='-r /tmp/force-ipv4.js' for npm audit, web-ext view/install (task-2643), and clean-dir npm ci/audit (not used for zod install task-2351) | Node 22 Happy Eyeballs algorithm on this host experienced DNS/IPv6 timeouts connecting to registry.npmjs.org without IPv4 precedence; npm audit / undici did not honor --dns-result-order=ipv4first. AGENT_SPEC rule on scripts did not permit creating scripts outside repo; recorded post-hoc as workaround. Note: previous turn erroneously reported a 2-line setDefaultResultOrder script, claimed zod install used it, and claimed git ls-remote used it (git ls-remote is not a Node process). Standard built-in Node 22 alternatives: --dns-result-order=ipv4first, --no-network-family-autoselection, or --network-family-autoselection-attempt-timeout=<ms>. Exit plan: use built-in Node flags without external scripts. | Agent / Owner |
| 2026-11-22 | D25 | Build-time Vite plugin (build/plugins/zod-eval-patch.ts) eliminating Zod Function constructors (ADR-0005) | WebExtension security policies forbid eval/Function constructors. Option (a) rewrites allowsEval probe and Doc.compile in pinned zod@4.6.7 at build time with exact-match count validation. Eliminates DANGEROUS_EVAL warning from web-ext lint without runtime overhead. | Owner / Agent |
| 2026-11-23 | D26 | Standing authorization for Phase 2 batch (P2-T2 to P2-T8, dev harness, gate prep). Local commits after each task once checks pass; no push, no amend, explicit paths, noreply author. No new dependencies. Exceptions granted for: message types in task 7, ErrorCode PATH_REJECTED, build flag HACKERSYNC_DEV, npm scripts verify and build:dev. | Owner batch authorization prompt 2026-11-23 for Phase 2 batch execution. | Owner |
| 2026-11-25 | D27 | Standing authorization for Phase 3 batch: Round 0 (Phase 2 fixes 0.1 through 0.9), security check 0.8, and Phase 3 tasks. Local commits only, zero push, zero amend, explicit file paths, author Muhammad Ali noreply, no new dependencies, no npx. | Owner Phase 3 batch authorization prompt 2026-11-25. | Owner |
| 2026-11-25 | D28 | Pure slug normalization and validation logic (`normalizeSlug`, `RESERVED_SLUGS`, `SLUG_STRICT_REGEX`) live in `src/shared/domain.ts` and are re-exported in `src/core/pathing.ts`. | Avoid layering violations: UI and background need slug normalization without importing filesystem path resolution logic from core. Domain rules remain pure functions in shared. | Agent / Owner |
| 2026-11-25 | D29 | Challenge details retrieval uses `GET /rest/contests/master/challenges/{slug}/` (JSON REST API) as primary source and embedded HTML initial-state extraction (`community.challenges.challenge['{contest}/{slug}'].detail`) as fallback, matching `<script>` by decoded content (`%22community%22` / `%22challenges%22`) never by tag index (P3-T1b). | REST JSON endpoint is lighter and immune to HTML script reordering, while HTML initial-state fallback covers cases where the standalone REST endpoint changes or returns unexpected shape (Risk R6 caveat on `history.har`). | Agent / Owner |
| 2026-11-25 | D30 | P4-T2 (`src/core/readme.ts`) uses Option A (zero external dependencies): a strict, pure-TypeScript HTML allowlist sanitizer and HTML→Markdown converter with zero DOM globals or runtime installs. | Avoids adding `turndown` / `DOMPurify` dependencies while keeping `src/core/` pure, deterministic, and isolated from DOM/browser APIs. | Owner / Agent |
| 2026-11-25 | D31 | Approved adding `"notifications"` permission to `src/manifest.ts` and updating `tests/unit/manifest.test.ts` for P4-T7. | Required before `NotificationsPort` can emit single coalesced sync notifications; pre-approved for Phase 4. | Owner |
| 2026-11-25 | D32 | Standing authorization for Phase 4 batch (`P4-T1`..`P4-T8`): local noreply commits only, no push, no amend, no new dependencies, no `npx`; `P4-T9` (manual browser smoke) deferred to owner verification pass. | Enables autonomous completion of all Phase 4 implementation and integration tests. | Owner |

## Risk log
| ID | Risk | Status | Notes |
|----|------|--------|-------|
| R1 | HackerRank API drift | open | Mitigation in PLAN §12 |
| R2 | Submit response unreadable via filterResponseData | closed | Covered by P0-S1: submit response IS readable; S1 captured the stream on Firefox 158.0.1; ADR-0001 accepted with caveat (polling fallback retained for resilience) |
| R3 | Assessment code leakage | open | Assessment guard + private default |
| R4 | OAuth scope breadth | open | Covered by P0-S2 (ADR-002 clear disclosure + private default) |
| R5 | minimatch ReDoS (GHSA-g3hv-75wg-m249) in dev tooling via eslint/typescript-eslint | accepted | Accepted for dev tooling only (no untrusted input reaches minimatch); revisit when upstream eslint/typescript-eslint updates; CI gates hard on `npm audit --omit=dev`, full audit non-blocking report |
| R6 | `private/history.har` provenance anomaly | accepted | File was rewritten on 2026-11-05 00:31 (owner did not edit it; all 120 entries dated 2026-10-31 22:50-23:05 EDT); holds no global submissions request; fixture attributed to `errors.har` #261; allowlist source "history.har entry 56" carries same caveat; raw HARs now read-only and checksummed |
| R7 | AMO data_collection_permissions required for listing | open | web-ext lint warning MISSING_DATA_COLLECTION_PERMISSIONS; decide when listing method is chosen in P8; do not guess a value |
| R8 | zod Function constructor in the bundle | closed | Option (a) implemented via build/plugins/zod-eval-patch.ts (ADR-0005); rewrites allowsEval probe and Doc.compile in pinned zod@4.6.7 at build time with exact-match count assertions; dist/background.js contains zero Function constructors; web-ext lint emits zero DANGEROUS_EVAL warnings; build invariant test passes |
| R9 | GitHub token expiry without refresh | open | OAuth app configured with "Expire user access tokens" OFF per Spike 2; if user toggles expiry or uses expiring PAT, API returns 401 and UI prompts re-authentication (mapped to GITHUB_UNAUTHORIZED) |
| R10 | Login polling relies on sub-minute alarms | open | Unverified in a signed release build; the temporary add-on may behave differently; alternative: poll from an open extension page; decide after the P2 smoke and P7-T10. |

## Open questions
| # | Question | Owner | Status |
|---|----------|-------|--------|
| 1 | Final name and `gecko.id` domain | owner | closed (`hackersync@muhammadali.dev`) |
| 2 | OAuth App client id | owner | closed (`Ov23liq07czKZzdMe8yA`, Device Flow enabled, token expiry off) |
| 3 | Folder template default (flat vs by domain) | owner | closed (D15: flat `<slug>/` at repo root; `name_dir` optional setting, default empty) |
| 4 | Bulk import required in v1? | owner | closed (yes, in v1) |
| 5 | AMO listed vs unlisted | owner | open (remains open until P8) |

## Session log
Add one entry per session (newest first).

### 2026-11-25 — session 17
Worked on: Phase 3 — HackerRank adapter (`P3-T1` through `P3-T8`, `docs/P3-GATE-CHECKLIST.md`, Decision D29, and parallel build-test isolation)
Done:
- P3-T1b: Generated `tests/fixtures/hackerrank/challenge-details-rest.json` from `history.har` entry #56 (Risk R6 caveat), updated `scripts/sanitize-fixtures.ts` and `scripts/verify-all.mjs` for dynamic fixture count, verified 12/12 fixtures (714 keys, 0 diffs, 0 leaks), and recorded Decision D29 (REST primary, content-matched HTML initial-state fallback). Committed in `9603a34`.
- P3-T1: Implemented strict Zod schemas in `src/adapters/hackerrank/schema.ts` and `parseHackerRankPayload` (`ADAPTER_SCHEMA_MISMATCH` with endpoint + field paths only, zero partial output). Added 15 contract & drift tests in `tests/unit/hackerrank-schema.test.ts`. Committed in `1e7d923`.
- P3-T2: Implemented cookie-authenticated `createHackerRankClient` and `extractChallengeDetailFromHtml` in `src/adapters/hackerrank/client.ts` (`credentials: 'include'`, `cache: 'no-store'`, origin lock, concurrency-1 spacing, 401/redirect -> `NEEDS_HR_LOGIN`, 429/403+Retry-After -> `RATE_LIMITED`, 5xx/network -> `NETWORK`, REST primary + HTML fallback). Added 12 tests in `tests/unit/hackerrank-client.test.ts`. Committed in `f685537`.
- P3-T3: Added `WebRequestPort` / `StreamFilterPort` (`src/shared/ports.ts`), `WebExtWebRequest` (`src/platform/webRequest.ts`), `FakeWebRequest` (`tests/fakes/FakeWebRequest.ts`), and `attachSubmissionDetector` (`src/adapters/hackerrank/detect.ts`) with mandatory byte-identical pass-through (UTF-8 and gzip via `DecompressionStream`), `disconnect()` on error, and ephemeral in-memory CSRF capture. Committed in `1f0f3d8`.
- P3-T4: Implemented `findFallbackSubmission` and `pollFallbackSubmission` in `src/adapters/hackerrank/detect.ts` with 4 fallback tests in `tests/unit/hackerrank-detect.test.ts`. Committed in `7cf3b16`.
- P3-T5: Implemented `classifySubmissionVerdict`, `computeVerdictPollDelayMs`, `probeSubmissionVerdict`, and `pollVerdict` in `src/adapters/hackerrank/verdict.ts` with 12 tests in `tests/unit/hackerrank-verdict.test.ts`. Committed in `805507b`.
- P3-T6: Added normalized domain contracts (`src/shared/domain.ts`), expanded real fixture-observed HackerRank language IDs (`src/core/languages.ts`), and implemented `src/adapters/hackerrank/normalize.ts` with tests in `tests/unit/hackerrank-normalize.test.ts`, `tests/unit/languages.test.ts`, and `tests/unit/pathing.test.ts`. Committed in `3838935`.
- P3-T7: Implemented fail-closed assessment guard (`src/adapters/hackerrank/guard.ts`) and 26 tests in `tests/unit/hackerrank-guard.test.ts`. Committed in `a02b832`.
- P3-T8: Implemented stateful in-memory mock HackerRank server (`tests/mocks/hackerrank/index.ts`) and 4 full-flow adapter tests in `tests/unit/mock-hackerrank.test.ts`. Committed in `f4afe5a`.
- Isolated `tests/unit/check-ext-warnings.test.ts` onto a dedicated temporary build directory via `createViteConfig` in `vite.config.ts` to eliminate parallel `dist/` build races in CI, and added `docs/P3-GATE-CHECKLIST.md`.
Next: Owner approves Phase 4 pre-questions (`turndown`/HTML sanitizer for P4-T2, `notifications` manifest permission for P4-T7, P4 batch authorization) and runs P1/P2/P3 manual Firefox smoke checks when ready.

### 2026-11-25 — session 16
Worked on: Phase 3 batch Round 0 (Phase 2 fixes 0.1 through 0.9, pre-push security audit 0.8)
Done:
- Task 0.1: Required Zod schemas on all GitHub client methods and committer API calls (D8). Removed `ok(rawData as T)` and `Raw*` casts. Added `CreateUpdateFileResponseSchema`, `FolderContentResponseSchema`, and `EmptyBodySchema`. Added 4 contract failure tests in `tests/unit/committer.test.ts` (malformed ref, commit, tree, contents). Committed in `8461744`.
- Task 0.2: Guarded against null or whitespace-only token in `src/adapters/github/api.ts`, returning `NEEDS_AUTH` without calling `fetch`. Added 2 unit tests in `tests/unit/github-api.test.ts`. Committed in `1c633a4`.
- Task 0.3: Made login polling resilient to temporary network drops (rescheduling poll until expiry instead of terminating). In `handleAuthAlarm`, if `auth` token already exists, clears alarm, sets flow to idle, clears device code, and aborts polling without network call. Added 2 unit tests in `tests/unit/github-auth.test.ts`. Committed in `bfafdea`.
- Task 0.4: Implemented identity verification recovery. Added IPC message `GITHUB_VERIFY` with request/response schemas in `src/shared/messages.ts`. Handled `GITHUB_VERIFY` in `src/background/router.ts`: calls `/user` with `UserResponseSchema`; on success updates auth to `verified: true`; on 401 clears auth and sets `authFlow` error `NEEDS_AUTH`; on network error preserves auth with `verified: false` and returns `NETWORK`. Updated dev harness "Retry Identity Verification" button to send `GITHUB_VERIFY`. Added tests in `tests/unit/messages.test.ts` and `tests/unit/router.test.ts`. Committed in `781cad8`.
- Task 0.5: Enforced single source of truth for repository setting. Removed `selectedRepo` from `src/background/router.ts`, `src/background/auth-flow.ts`, and test files. Repository is stored exclusively in `settings.repo`. Committed in `69f7f97`.
- Task 0.6: Implemented dev-build safety marker. In `src/manifest.ts`, `generateManifest({ isDev })` sets name to `'HackerSync (DEV)'` when `isDev` is true. In `vite.config.ts`, writes `dist/DEV_BUILD` in dev mode. Created Node-only script `scripts/assert-prod-dist.mjs` asserting `dist/DEV_BUILD` does not exist and manifest name does not contain `(DEV)`. Updated `package.json` `"ext:build"` to assert production dist before packaging. Added tests in `tests/unit/manifest.test.ts` and `tests/unit/build.test.ts`. Committed in `2bc960e`.
- Task 0.7: Recorded Decision D28 for pure slug normalization logic in `src/shared/domain.ts` re-exported in `src/core/pathing.ts`.
- Task 0.8: Executed pre-push security audit:
  - `git log origin/main..HEAD --format=%ae | grep -vc "users.noreply.github.com"` -> 0 (clean).
  - `git log -p --format= origin/main..HEAD | grep -ic "gmail"` -> 3 (non-zero: triggered by documentation prose `0 gmail occurrences` in `TRACKER.md`, 0 personal email leaks in git history). Hard stop per batch instructions.
- Task 0.9: Verified R10 text and checklist references.
Verified:
- `npm run verify` passes all checks in clean archive.
- Zero dependencies added; zero npx commands used; 100% noreply author identity.
- Hard stop executed at 0.8 per rule before Phase 3 execution.

### 2026-11-23 — session 15
Worked on: Phase 2 batch (GitHub integration: verify-all script, pathing & language map, mock GitHub server, typed REST client, device flow client & background coordinator, repo operations, Git Data committer with idempotency & empty repo bootstrap, background router integration, dev smoke harness with build-time tree-shaking, P2 gate checklist & ADR updates)
Done:
- Task 0: Created `scripts/verify-all.mjs`, `scripts/verify-all.d.mts`, added `npm run verify` script, and added 12 tests in `tests/unit/verify-all.test.ts`. Committed in `72d32c2`.
- Task 1: Implemented `src/core/languages.ts`, `src/core/pathing.ts` (slug normalization `^[a-z0-9][a-z0-9-]*$`, collision checks, segment-by-segment `name_dir` max depth 2 validation, `OWNERSHIP_MARKER`), added `ErrorCode.PATH_REJECTED` in `src/shared/errors.ts`. Added 5 tests in `tests/unit/languages.test.ts` and 35 tests in `tests/unit/pathing.test.ts`. Committed in `d847fb6`.
- Task 2: Implemented in-memory mock GitHub server in `tests/mocks/github/index.ts` (device flow, token issuance, repos, Git Data API trees/commits/refs, conflict simulation, empty repo handling). Added 8 tests in `tests/unit/mock-github.test.ts`. Committed in `0dbffc6`.
- Task 3: Implemented typed GitHub REST client in `src/adapters/github/api.ts` with rate-limit tracking (`x-ratelimit-remaining`, `x-ratelimit-reset`, `retry-after`) and domain error mapping. Added 11 tests in `tests/unit/github-api.test.ts`. Committed in `402e62a`.
- Task 4: Implemented RFC 8628 device flow client in `src/adapters/github/auth.ts`, alarm-driven login coordinator in `src/background/auth-flow.ts` with ephemeral `deviceCode` cleanup on terminal states and slow_down handling. Added constants in `src/shared/constants.ts` and 6 tests in `tests/unit/github-auth.test.ts`. Committed in `b2ebb43`.
- Task 5: Implemented repo operations in `src/adapters/github/repos.ts` (`listRepositories`, `createRepository` with private default, `verifyPushPermission`, `getDefaultBranch`). Added 7 tests in `tests/unit/github-repos.test.ts`. Committed in `f387666`.
- Task 6: Added `Committer` port to `src/shared/ports.ts`, implemented `GitDataCommitter` in `src/adapters/github/committer.ts` (atomic single commit with N files, tree-level idempotency returning noop status, automatic empty-repo bootstrap via Contents API on 404/409, ref-race retry up to 3 attempts with `cache: 'no-store'`, dual path safety check). Added 8 tests in `tests/unit/committer.test.ts`. Committed in `51ee9c1`.
- Task 7: Added 8 GitHub message schemas in `src/shared/messages.ts`, integrated handlers into `src/background/router.ts`, wired top-level synchronous alarm listener in `src/background/index.ts`. Added 11 tests in `tests/unit/messages.test.ts` and 15 tests in `tests/unit/router.test.ts`. Committed in `acf4c51`.
- Task 8: Implemented dev smoke harness in `src/ui/options/dev-harness.ts` with compile-time tree-shaking flag `__HACKERSYNC_DEV__` (`npm run build:dev`). Added dev message `DEV_PUSH_SMOKE` in router, added browser-safe base64 helpers in committer. Verified 0 dev symbols in production `dist/`. Added 3 tests in `tests/unit/dev-harness.test.ts` and updated `tests/unit/build.test.ts`. Committed in `ddd41c4`.
- Task 9: Created `docs/P2-GATE-CHECKLIST.md` with explicit owner runbook, updated `docs/adr/0002-github-device-flow-auth.md` and `docs/adr/0004-git-commit-strategy-and-bootstrap.md` with Phase 2 implementation details, recorded Decision D26 and Risk R9 in `docs/TRACKER.md`.
Verified:
- `npm run verify` passes all 14 checks in fresh git archive.
- 293 passed | 1 skipped (294 total) across 25 test files in clean archive (294 passed when private/ present).
- Production build tree-shakes 100% of dev harness code.
- Zero dependencies added; zero npx commands used; 100% noreply author identity.
Next: Owner completes manual verification in Firefox per `docs/P2-GATE-CHECKLIST.md`.

### 2026-11-22 — session 14
Worked on: Phase 1 corrections (claim corrections, bisect table across 13 commits, /tmp/force-ipv4.js audit and D24 correction, P1-GATE-CHECKLIST permissions correction, Option a Vite plugin build-time elimination of Function constructors, ADR-0005, allowlist cleanup)
Done:
- Claim corrections: updated docs to ensure no false claims (Spike 1 page behavior was never confirmed; router uses no eval/dynamic code only after Option a; bisectability verified across 13 commits; Phase 0 verified with S1/S2 caveats).
- Verified bisectability across all 13 commits in `git rev-list --reverse 6fbd11c^..HEAD`: archived fresh, `npm ci --ignore-scripts`, `typecheck`, `lint --max-warnings 0`, full `npm test`, `build`. All 13 passed cleanly (test counts progressed from 138 passed | 1 skipped to 190 passed | 1 skipped in clean archive; 139 to 191 passed when private/ is present).
- Audited `/tmp/force-ipv4.js` (8 lines, sha256 `02ae75c117589d41f9202ee94f6e9f8e60259f3ec346abd993eac955924f9a0c`) and listed every command using NODE_OPTIONS. Corrected Decision D24, noting the reporting error and recording built-in Node 22 flags (`--dns-result-order=ipv4first`, `--no-network-family-autoselection`, `--network-family-autoselection-attempt-timeout`).
- Corrected permissions list in `docs/P1-GATE-CHECKLIST.md` using node one-liner on `dist/manifest.json`.
- Implemented Option (a) per ADR-0005: `build/plugins/zod-eval-patch.ts` transforms `allowsEval` probe and `Doc.compile` in pinned `zod@4.6.7` with exact-match count validation. Zero Function constructor paths remain in `dist/background.js`.
- Flipped `build.test.ts` to normal test (no longer `it.fails`), removed `DANGEROUS_EVAL` from web-ext warning allowlist, and added unit tests in `tests/unit/zod-eval-patch.test.ts`. Closed Risk R8 and recorded Decision D25.
Verified:
- `npm run typecheck`: clean (0 errors)
- `npm run lint`: clean (0 warnings, max-warnings 0)
- `npm run format`: clean (all files match Prettier)
- `npm test`: 190 passed | 1 skipped (191 total) across 16 test files in clean archive (191 passed | 0 skipped when private/ is present)
- `npm run build`: clean (background.js: 103,214 raw bytes / 29,751 gzip bytes; measured -127 raw bytes / -35 gzip bytes)
- `npm run ext:lint`: 0 errors, 0 notices, 1 warning (`MISSING_DATA_COLLECTION_PERMISSIONS`)
- `node scripts/check-ext-warnings.mjs`: PASS with 1 expected warning

### 2026-11-22 — session 13
Worked on: Phase 1 follow-up (git action SHA verification, bisectability verification of 9 batch commits, DANGEROUS_EVAL investigation and build test update, zod-config centralization, /tmp/force-ipv4.js audit and D24 record, full npm audit report, P1-GATE-CHECKLIST rewrite with explicit Firefox steps, CI checkout fetch-depth fix and web-ext warning codes validator)
Done:
- Missing report data: raw git ls-remote output for action SHAs, author domain verification (all 9 commits from users.noreply.github.com), and git show --stat captured.
- Bisectability verification: independently archived each of the 9 batch commits (`6fbd11c`, `4765e9b`, `605def0`, `79943e0`, `695a548`, `3549a89`, `889c49d`, `d3f8313`, `afded5f`) into fresh temp dirs; ran `npm ci --ignore-scripts`, `typecheck`, `lint --max-warnings 0`, `test`, `build`. All 9 commits passed 100%.
- Centralized Zod configuration: created `src/shared/zod-config.ts` enforcing `z.config({ jitless: true })` as a side-effect import. Added unit tests in `tests/unit/zod-config.test.ts` (static verification + isolated Node process). Committed in `54c5bc4`.
- DANGEROUS_EVAL investigation: analyzed 4 options (a: build-time alias/stub, b: zod/v3, c: custom validators, d: keep jitless) with bundle sizes and AMO risk. Added Risk R8. Updated `tests/unit/build.test.ts` to detect Function constructors in `dist/` and marked as known failure tied to R8. Committed in `b603d3a`.
- CI improvements: removed `fetch-depth: 0` from `.github/workflows/ci.yml`. Implemented `scripts/check-ext-warnings.mjs` + declaration and unit test to strictly enforce allowed web-ext warning codes (`MISSING_DATA_COLLECTION_PERMISSIONS`, `DANGEROUS_EVAL`). Committed in `0a40d90`.
- Rewrote `docs/P1-GATE-CHECKLIST.md` with explicit step-by-step instructions for Firefox verification in `hackersync-dev` profile and action SHA verification.
- Audited `/tmp/force-ipv4.js` and recorded Decision D24.
- Ran full `npm audit`: 9 moderate vulnerabilities from minimatch in dev dependencies (tracked in Risk R5).
Verified:
- `npm run typecheck`: clean (0 errors)
- `npm run lint`: clean (0 warnings, max-warnings 0)
- `npm run format`: clean (all files match Prettier)
- `npm test`: 182 passed | 1 expected fail | 1 skipped (184 total) across 15 test suites in clean archive (183 passed | 1 expected fail | 0 skipped when private/ is present)
- `npm run build`: clean
- `node scripts/check-ext-warnings.mjs`: exits 0 with exactly allowed warnings
- `node scripts/check-lockfile-age.mjs`: all 442 packages verified
Next: Owner completes manual verification in Firefox per `docs/P1-GATE-CHECKLIST.md` and pushes to verify CI on GitHub.

### 2026-11-21 — session 12
Worked on: Batch authorization completing remainder of Phase 1 (P1-T5 fixes, P1-T8a lockfile age script, zod install, P1-T6 domain schemas & messages & router, web-ext install, P1-T7 web-ext scripts & popup placeholder, P1-T8 CI workflow & wider secret scan & cleanup, P1 gate prep)
Done:
- P1-T5 fixes: Applied ReDoS pre-regex 2000-char cap, key normalization (exact vs substring), diagnostic SHA/restricted-base64 rules, error resilience, diagnostics store write serialization. Committed in `6fbd11c`.
- P1-T8a: Built zero-dependency Node.js script `scripts/check-lockfile-age.mjs` + declaration `scripts/check-lockfile-age.d.mts`. Audited 442 package dependencies against 14-day cutoff `2026-11-07T20:54:12Z`. Added unit test suite `tests/unit/check-lockfile-age.test.ts` (5 tests passing). Committed in `605def0`.
- Dependency install `zod@4.6.7` (dependencies) via D17 procedure: 14-day cutoff `2026-11-07T20:28:12Z`. Verified clean `npm ci` in temp dir without legacy-peer-deps, `npm ls`, `npm audit --omit=dev` (0 vulnerabilities). Committed in `79943e0`.
- P1-T6: Implemented `src/shared/result.ts` (`Result<T, E>`), `src/shared/errors.ts` (`ErrorCode` enum), `src/shared/domain.ts` (JobState, Job, SolveRecord, SyncRecord, Settings, D15 nameDir validation), `src/shared/messages.ts` (discriminated union message envelope and strict payload schemas for PING, GET_STATUS, GET_SETTINGS, UPDATE_SETTINGS, GET_DIAGNOSTICS), `src/background/router.ts` (pure request router), and rewired `src/background/index.ts`. Enforced `z.config({ jitless: true })` for CSP compatibility. Built bundle, gzip 30.01 kB (well under 150 kB budget). Added 31 unit tests across `tests/unit/domain.test.ts`, `tests/unit/messages.test.ts`, `tests/unit/router.test.ts`. Committed in `695a548`.
- Dependency install `web-ext@10.8.0` (devDependencies) via D17 procedure: 14-day cutoff `2026-11-07T20:54:12Z`. Added 276 packages (total 443 in lockfile, well within ~800 limit). Verified clean `npm ci` in temp dir without legacy-peer-deps, `npm ls`, `npm audit --omit=dev`, and `scripts/check-lockfile-age.mjs`. Committed in `3549a89`.
- P1-T7: Added `ext:lint`, `ext:build`, `ext:run` scripts to `package.json`. Implemented popup placeholder in `src/ui/popup/index.ts` connecting via platform `messagingPort` and rendering status strictly via `textContent`. Added build invariants verification and 3 unit tests in `tests/unit/popup.test.ts`. `web-ext lint` verified clean (0 errors). Committed in `889c49d`.
- P1-T8: Created `.github/workflows/ci.yml` running on Node 22, checkout fetch-depth 0, and actions pinned to immutable commit SHAs (`actions/checkout@11d5960a326750d5838078e36cf38b85af677262`, `actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020`), covering all 14 QUALITY §7 steps. Widened `scripts/test-fixture-security.ts` to scan `src/`, `tests/`, `scripts/`, `docs/`, `spikes/` (109 files clean). Removed unused `addAlarmListener` from `src/platform/alarms.ts`. Deleted `.github/workflows/.gitkeep`. Committed in `d3f8313`.
- Gate prep: Drafted `docs/P1-GATE-CHECKLIST.md` with verification table and manual testing steps for owner. Updated `docs/TRACKER.md` with all commit hashes, decision log entries D20-D23, risk log R7.
Verified:
- `npm run typecheck`: clean (0 errors)
- `npm run lint`: clean (0 warnings, max-warnings 0)
- `npm run format`: clean (all files match Prettier)
- `npm test`: 178 passed | 1 skipped (179 total) across 13 test suites in clean archive (179 passed | 0 skipped when private/ is present)
- `npm run build`: built dist/ cleanly (background IIFE gzip 30.02 kB <= 150 kB budget, popup JS gzip 0.65 kB <= 250 kB budget)
- `npm run ext:lint`: 0 errors, 0 notices, 2 warnings (data_collection_permissions tracked in R7, Function constructor from Zod JIT fallback)
- `node --experimental-strip-types scripts/test-fixture-structure.ts`: passed (11/11 fixtures)
- `node --experimental-strip-types scripts/test-fixture-security.ts`: passed (109 files clean across repository)
- `node --experimental-strip-types scripts/test-fixture-equivalence.ts`: passed (11 fixtures, 574 keys)
- `npm audit --omit=dev`: 0 vulnerabilities
- `npm ls`: clean dependency tree (0 unmet peers)
Next: Owner completes manual check in Firefox (`npm run ext:run`) and pushes to verify CI on GitHub.

### 2026-11-21 — session 11
Worked on: P1-T5 (Redacting logger + diagnostics ring buffer, with unit tests)
Done:
- Implemented `src/shared/logger.ts`: pure redacting logger (`createLogger`) taking injected `ClockPort` and `sink`, returning `debug`, `info`, `warn`, `error`. Zero imports from outside `src/shared/`, zero `browser` API, zero `fetch`, zero `console.*`, zero `Date.now`/`Math.random`.
- ReDoS defense: capped strings at 2,000 characters before regex evaluation, bounding regex execution time to sub-millisecond O(1) and passing 5 MB tests in < 100 ms before applying final 500-char truncation.
- Key normalization and precision: normalized keys (lowercase, stripped non-alphanumerics); substring matching for `token`, `secret`, `password`, `passwd`, `authorization`, `cookie`, `csrf`, `session`, `apikey`; exact matching for `code`, `body`, `email`, `username`, `login`, `hackerid`, `userid`, `devicecode`, `usercode`, `accesstoken`, `refreshtoken`. Verified `errorCode` and `statusCode` survive unredacted.
- Useful diagnostic survival: commit/tree SHAs (40-hex and 64-hex) under allowed keys (`sha`, `oid`, `commitSha`, `treeSha`, `headSha`, `baseTreeSha`) survive hex redaction; 40-hex under `note` or in `msg` stays redacted. Restricted base64 rule (requires at least one of `+`, `=`, or mixed case with digits, and <= 2 slashes) ensuring REST URL paths pass through unchanged while query tokens are redacted.
- Error safety and path stack: wrapped walk in try/catch emitting `_logError: '[UNSERIALIZABLE]'` on failure (throwing getters, proxy errors, unhandled structures). Replaced permanent seen set with active path stack so shared non-cyclic (DAG) objects serialize correctly without false circular markers.
- Diagnostics ring buffer: `DiagnosticsRingBuffer` default capacity 500, deep-copy snapshots via `structuredClone`, and `export()` guarding invalid timestamps with `invalid-time` fallback.
- Diagnostics persistence store: `DiagnosticsStore` persisting `warn` and `error` immediately while batching `debug`/`info` (threshold 25 or flush). Writes serialized through promise chain (zero timers) preventing concurrent overwrite races.
- Updated P1-T8 task description: added security script widening to `src/` and `tests/`, test secret string concatenation requirement, and gitleaks evaluation.
- Formatted all files with Prettier.
Verified:
- `npm run typecheck`: clean (0 errors)
- `npm run lint`: clean (0 warnings, 0 errors, max-warnings 0)
- `npm run format`: clean (all files match Prettier)
- `npm test`: 139 passed | 1 skipped (140 total) across 8 test suites in clean archive (140 passed | 0 skipped when private/ is present; 43 tests in logger and diagnostics)
- `npm run build`: built dist/ cleanly (IIFE bundle)
- `node --experimental-strip-types scripts/test-fixture-structure.ts`: passed (11/11 fixtures)
- `node --experimental-strip-types scripts/test-fixture-security.ts`: passed (46 files)
- `node --experimental-strip-types scripts/test-identity-leak.ts`: passed (0 leaks)
- `node --experimental-strip-types scripts/test-fixture-equivalence.ts`: passed (11 fixtures)
- `npm audit --omit=dev`: 0 vulnerabilities
- `npm ls`: clean dependency tree (zero new dependencies added)
Next: Await owner approval of P1-T5 commits.

### 2026-11-21 — session 10
Worked on: Step 0 (split fixture validation into CI-safe and local-only, quality docs update, PLAN check for slug), P1-T4 (`platform/` ports with in-memory fakes)
Done:
- Step 0: Created `scripts/test-fixture-structure.ts` for CI-safe fixture structure and metadata validation without requiring `private/`. Updated `scripts/test-fixture-equivalence.ts` to skip cleanly with code 0 when `private/` is absent. Updated `docs/QUALITY.md` §7 step 6 and `docs/TRACKER.md` P1-T8 task description. Grepped `docs/PLAN.md` for leftover `<slug>` (0 found; all remaining occurrences are domain concept or normalization rule explanations).
- Implemented `src/shared/ports.ts` with type-only interfaces: `StoragePort` (get/set/remove/clear/onChanged), `AlarmsPort` (create/clear/get/onAlarm), `NotificationsPort` (show/clear), `MessagingPort` (send/onMessage, with TODO for P1-T6 zod schemas), `BadgePort` (setText/setColor), `ClockPort` (now), `RandomPort` (randomId). Zero imports, zero runtime code.
- Implemented real platform wrappers in `src/platform/`: `storage.ts` (storage.local ONLY, filtered onChanged, 0 storage.sync), `alarms.ts` (alarmsPort, top-level synchronous registration), `notifications.ts`, `messaging.ts`, `badge.ts`, `clock.ts` (systemClock), `random.ts` (systemRandom).
- Implemented in-memory test fakes in `tests/fakes/`: `FakeStorage`, `FakeAlarms`, `FakeNotifications`, `FakeMessaging`, `FakeBadge`, `FakeClock`, `FakeRandom`, and barrel export in `tests/fakes/index.ts`.
- Rewired `src/background/index.ts` to register its alarm listener synchronously at top level via `alarmsPort.onAlarm(...)` without raw `browser.alarms` global.
- Created `tests/unit/ports-contract.test.ts` running 60 contract tests and security invariants proving equivalent behavior across real WebExt wrappers and in-memory fakes, plus invariants ensuring zero `storage.sync`, zero `console.*`, zero `setTimeout`/`setInterval` in platform, and verified top-level synchronous registration in `background/index.ts`.
- Formatted all files with Prettier; verified typecheck, lint, vitest (97/97 tests passing across 6 suites), build, fixture scripts, audit, and ls.
Verified:
- `npm run typecheck`: clean (0 errors)
- `npm run lint`: clean (0 warnings, 0 errors, max-warnings 0)
- `npm run format`: clean (all files match Prettier)
- `npm test`: 96 passed | 1 skipped (97 total) across 6 test suites in clean archive (97 passed | 0 skipped when private/ is present)
- `npm run build`: built dist/ cleanly (IIFE background.js without module syntax)
- `node --experimental-strip-types scripts/test-fixture-structure.ts`: passed (11/11 fixtures)
- `node --experimental-strip-types scripts/test-fixture-security.ts`: passed (46 files)
- `node --experimental-strip-types scripts/test-identity-leak.ts`: passed (0 leaks)
- `node --experimental-strip-types scripts/test-fixture-equivalence.ts`: passed (11 fixtures)
- `npm audit --omit=dev`: 0 vulnerabilities
- `npm ls`: clean dependency tree (zero new dependencies added)
Next: P1-T5 (Redacting logger + diagnostics ring buffer, with unit tests).

### 2026-11-21 — session 9
Worked on: P1-T4b (@types/firefox-webext-browser installation per D17), TRACKER reconciliation
Done:
- Installed `@types/firefox-webext-browser@143.0.1` per D17 procedure (`--legacy-peer-deps`, `--before=2026-11-07T07:47:18.000Z`, `--ignore-scripts`).
- Removed `src/platform/browser-types.d.ts` and added package to `tsconfig.json` `compilerOptions.types`.
- Verified D17 criteria in isolated clean temp directory (`/tmp/tmp.f6MlkaYouQ`): `npm ci --ignore-scripts` without `--legacy-peer-deps` passed in 8s; `npm ls` clean; `npm audit --omit=dev` reported 0 vulnerabilities.
- Verified test suite: 37/37 tests pass across 5 test suites (`vitest run`), `tsc --noEmit` clean, `eslint . --max-warnings 0` clean, `prettier --check .` clean, `vite build` clean.
- Committed P1-T4b as commit `0d9e5c5`.
- Added `scripts/check-lockfile-age.mjs` requirement to P1-T8 task description in TRACKER.
Next: P1-T4 (`platform/` ports with in-memory fakes for tests).

### 2026-11-20 — session 8
Worked on: P1-T2 commit finalization, P1-T3 folder skeleton & ESLint import-boundary rules
Done:
- Configured local repo identity (`git config --local user.email` pointing to the GitHub noreply domain `users.noreply.github.com`) without touching global config; audited committed files for identity leaks (0 gmail occurrences); created commit `e6be142` for P1-T2 (local only, no push).
- Established folder skeleton per PLAN §4.4/§9: kept `.gitkeep` only in empty directories (`src/core`, `src/adapters/hackerrank`, `src/adapters/github`, `src/ui/components`, `src/ui/hooks`, `src/shared`); removed `.gitkeep` from folders with source code (`src/platform`, `src/background`, `src/content`, `src/ui/popup`, `src/ui/options`, `src/ui/onboarding`).
- Created ambient browser types in `src/platform/browser-types.d.ts` (temporary until P1-T4b); refactored `src/background/index.ts` to consume `src/platform/alarms.ts` instead of declaring `browser` global directly.
- Created placeholder files `src/platform/messaging.ts` and `src/platform/storage.ts`.
- Configured error-level architecture and boundary rules in `eslint.config.js`:
  - `src/**`: forbidden `eval`, `new Function`, `innerHTML`/`outerHTML`/`insertAdjacentHTML` assignments/calls, and imports of `tests/` or `scripts/`.
  - `src/core/**`: restricted imports from `adapters`, `platform`, `background`, `content`, `ui`; restricted globals `browser`, `window`, `document`, `fetch`, `localStorage`, `XMLHttpRequest`, `setTimeout`, `setInterval`; restricted properties `Date.now`, `Math.random`.
  - `src/adapters/**`: may import `core` and `shared`; restricted imports from `platform`, `background`, `content`, `ui`; only adapters may use `fetch`.
  - `src/platform/**`: the only place permitted to use `browser` global; may import `shared` only.
  - `src/background/**`: may import `core`, `adapters`, `platform`, `shared`; restricted imports from `ui`, `content`; no `browser` global directly (must use `platform`), no `fetch`.
  - `src/ui/**`: may import only `shared`, `platform/messaging`, and `platform/storage`; restricted `browser` and `fetch`.
  - `src/content/**`: may import `shared` only; restricted `browser` and `fetch`.
  - `src/shared/**`: leaf layer; restricted from importing anything else in `src/`; restricted `browser` and `fetch`.
- Added automated programmatic boundary tests in `tests/unit/import-boundaries.test.ts` verifying all 8 negative boundary violation scenarios and permitted positive cross-layer imports.
Verified:
- `tsc --noEmit` clean (0 errors).
- `eslint .` clean (0 errors, 0 warnings).
- `prettier --check .` clean.
- `npx vitest run` passes 25/25 tests across 5 test suites.
- `npm run build` succeeds (Vite multi-entry bundling background.js, content.js, popup.html, options.html, onboarding.html).
- `npm ls` clean; `npm audit --omit=dev` reports 0 vulnerabilities.
Decisions:
- P1-T3 implemented and boundary rules verified with programmatic test suite; awaiting owner approval to commit.
Next: Owner approval to commit P1-T3, then proceed to P1-T4 (`platform/` ports with in-memory fakes).

### 2026-11-11 — session 7
Worked on: Phase 1 cleanup, remote push of commits A & B, P1-T2 (Vite multi-entry build + manifest generator)
Done:
- Enforced hard rule in AGENT_SPEC §3 rejecting `npx`/`npm exec` for undeclared packages and requiring `node --experimental-strip-types` (Decision D14).
- Added Task P3-T1b to TRACKER for REST challenge details fixture & primary source selection.
- Verified clean status and pushed `main` to `origin` (commits 6100557, 44b27a9, b0d1a3e).
- Declared `vite@8.3.5` as direct devDependency per D17 (`--legacy-peer-deps`, exact pin, `--before=2026-10-31`, `--ignore-scripts`).
- Implemented `src/manifest.ts` pure generator function for MV2 manifest per PLAN §9 with gecko ID `hackersync@muhammadali.dev` and TODO marker for `data_collection_permissions`.
- Implemented stub sources: `src/background/index.ts` with top-level alarm listener; `src/content/toast.ts` empty module; plain heading stubs in `src/ui/popup/`, `src/ui/options/`, `src/ui/onboarding/`.
- Created HTML entry pages (`popup.html`, `options.html`, `onboarding.html`) with zero inline scripts and zero remote URLs.
- Configured `vite.config.ts` with `hackersync-extension-builder` plugin compiling background and content scripts as self-contained classic IIFE scripts (no top-level import/export) and generating `dist/manifest.json`.
- Added unit tests: `tests/unit/manifest.test.ts` (manifest invariants) and `tests/unit/build.test.ts` (build output invariants, no top-level import/export, no eval/new Function).
- Verified typecheck, lint, prettier, full vitest suite (14 tests passed), `vite build`, `npm ls`, and `npm audit --omit=dev`.
Verified:
- `npx tsc --noEmit`: 0 errors
- `npx eslint .`: 0 errors, 0 warnings
- `npx prettier --check .`: all files match
- `npx vitest run`: 14 passed across 4 test files
- `npx vite build`: successfully built all pages and scripts into `dist/`
- `npm ls`: 0 unmet dependencies
- `npm audit --omit=dev`: 0 vulnerabilities
- `npm ci --ignore-scripts` in clean temp dir: passed
Next: Owner review of P1-T2 diff; proceed to P1-T3 (folder skeleton and ESLint import boundaries).

### 2026-11-06 — session 6
Worked on: P1-T1 (Scaffold and tooling initialization)
Done:
- Closed Phase 0 exit gate in commit 6100557 citing evidence from commits 89e0f06 and 4d42f6b.
- Recorded Decision D16: TypeScript pinned to 6.0.3 (not 7) due to typescript-eslint 8.72.0 peerDependency requirement (<6.1.0); pinned exact dependencies with 14-day cutoff (--before=2026-10-23) and ignore-scripts.
- Created project `.npmrc` with `save-exact=true` and `ignore-scripts=true`. Verified in isolated test dir that `npm ci --ignore-scripts` succeeds without `legacy-peer-deps`.
- Installed pinned devDependencies: `typescript@6.0.3`, `@types/node@22.20.5`, `eslint@10.13.0`, `@eslint/js@10.0.1`, `typescript-eslint@8.72.0`, `prettier@3.9.10`, `vitest@4.1.12`.
- Formatted `package.json` with scripts: `typecheck`, `lint`, `test`, `format`, `build`.
- Configured `tsconfig.json` with strict options (`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `exactOptionalPropertyTypes`, `allowImportingTsExtensions`, `noEmit`).
- Configured `eslint.config.js` with flat config recommended rules and `.prettierrc` / `.prettierignore`.
- Configured `vitest.config.ts` and added passing smoke unit test `tests/unit/smoke.test.ts`.
- Verified typecheck, linting, tests, and formatting all pass cleanly with exit code 0.
- Audited lockfile (164 packages): verified 100% published before 2026-10-23, 100% resolved on registry.npmjs.org.
- Evaluated GHSA-g3hv-75wg-m249: recorded Risk R5 (accepted for dev tooling only, zero untrusted input). `npm audit --omit=dev` verified 0 vulnerabilities.
Verified:
- `npx tsc --noEmit`: 0 errors
- `npx eslint .`: 0 errors, 0 warnings
- `npx vitest run`: 4 passed (2 test files: smoke + identity-allowlist)
- `npx prettier --check .`: all matched files use prettier code style
- `npm audit --omit=dev`: 0 vulnerabilities
- `npm ls --depth=0`: clean tree with 0 unmet peers
- `node --experimental-strip-types scripts/test-fixture-security.ts`: passed (46 files)
- `node --experimental-strip-types scripts/test-fixture-equivalence.ts`: passed (11 fixtures, 574 keys, 0 diffs)
- `node --experimental-strip-types scripts/test-identity-leak.ts`: passed (0 leaks, 8 allowlisted non-identity author matches)
Decisions:
- D16: TypeScript 6.0.3 compatibility pin; supply-chain install rules.
- D17: Package addition procedure using command-scoped `--legacy-peer-deps`, temp dir clean `npm ci`, and strict CI checks (`npm ci`, `npm ls`, `npm audit --omit=dev`).
Risks:
- R5: minimatch ReDoS in dev tooling accepted; CI gates on `npm audit --omit=dev`.
- R6: `private/history.har` anomaly recorded; raw HARs read-only and checksummed.
Next: Owner approval of P1-T1; proceed to P1-T2 (Vite multi-entry build & manifest generator).

### 2026-11-03 — session 5
Worked on: P0-S1 partial verification, P0-S2 verification, P0-S3 verification, ADR-0001/2/3/4 updates, S4 execution and cache-bypass hardening, D15 root folder layout and path-safety rules
Done:
- Received empirical verification for Spike 3 on Firefox 158.0.1 (spike-test profile): scheduled alarm fired, script revived, and job resumed from `storage.local`. Confirmed that `createdInSession` and `resumedInSession` IDs differed, and boot count increased by 1 between before and after the test (final value was 12 after repeated testing).
- Recorded popup state and termination method: popup closed before alarm: not confirmed; background script terminated manually, or stopped by itself: not confirmed; Inspect clicked: not confirmed.
- Recorded architectural observation: Firefox took longer than 15 s to unload an idle background page on its own, confirming tests should terminate it manually.
- Updated ADR-003 to status "verified" with explicit architectural rules: never keep job state in memory; persist before each side effect; resume directly from alarm handlers; registering listeners at top level is strictly required.
- Marked P0-S3 done in TRACKER.md with empirical evidence and Firefox version.
- Received empirical test results for Spike 1 on Firefox 158.0.1 (spike-test profile): submit stream captured (`id`, slug `"py-hello-world"`, contest `"master"`, status `"Processing"`); cookie-only GET on single submission returned HTTP 200 with verdict (no CSRF header sent); cookie-only GET on global history returned HTTP 200 with 5 items (total reported 188); decode path: not recorded; HackerRank page behaved normally after submitting: not confirmed.
- Updated ADR-0001 to status "partially verified" with only this evidence.
- Updated `docs/hackerrank-api-notes.md`: single-submission GET and global history GET work with cookies only (observed, one session, one date); CSRF capture is a fallback only; global history scope (practice only or mixed) stays UNKNOWN.
- Received empirical test results for Spike 2 on Firefox 158.0.1 (spike-test profile): Device Flow worked from background page; scope `read:user`; token stored in `storage.local`; no `expires_in`, no `refresh_token` (token expiry off); `GET /user` returned HTTP 200. Polling by `browser.alarms` worked after the timer fix.
- Noted OAuth Device Flow repo scope limitation: Spike 4 used a fine-grained PAT, so it did NOT verify the OAuth Device Flow `repo` scope. Concluded P0-S2 as "accepted, repo scope deferred to P2-T9", updated ADR-0002 status to "accepted, repo scope deferred to P2-T9", and added requirement to P2-T9 to confirm a device-flow token with the narrowest scope can commit to a private repo.
- Moved `TEST_GUIDE.md` into `docs/TEST_GUIDE.md`.
- Updated Spike 4 to support fine-grained Personal Access Tokens limited strictly to the sandbox repo (`Contents: read/write`), with dedicated token input, save/forget controls in the S4 popup, keeping the token exclusively in `storage.local` via background script (`s4_has_token` boolean exposed to popup).
- Received empirical test results for Spike 4 on Firefox 158.0.1 (spike-test profile, sandbox repo): Step 1 empty-repo bootstrap OK (`PUT /contents/README.md`); Step 2 REST two-file atomic commit OK (`attemptsNeeded: 1`); Step 3 GraphQL failed with `STALE_DATA` right after Step 2.
- Formulated and implemented hypothesis: GitHub API GET responses are cacheable for ~1 minute, so `getHeadRef` in Step 3 likely returned a stale cached HEAD commit SHA from before Step 2. Added `cache: 'no-store'` to all fetch calls in `committer.js`.
- Received empirical test results for Spike 4 rerun on Firefox 158.0.1 (spike-test profile, sandbox repo, fine-grained PAT): Step 2 repeated OK; Step 3 GraphQL OK right after it (`expectedHeadOidUsed` = the Step 2 commit). Before `cache: 'no-store'`, the same sequence failed with `STALE_DATA`.
- Recorded observation: cache explanation supported by rerun, not isolated. Commit count on the sandbox repo: not recorded. Verified badge: REST: not recorded, GraphQL: not recorded.
- Recorded finding: repeated Step 2 produced an identical `treeSha`, revealing that repeated pushes without changes create empty commits unless checked. Adopted new architectural rule: before pushing, compare the new tree SHA with the HEAD commit's tree SHA (`base_tree`), and skip the push if equal. Added to PLAN §2, §4.3, §8, QUALITY §2, §4.3, and ADR-0004.
- Updated ADR-0004: v1 uses the REST Git Data committer; GraphQL `createCommitOnBranch` confirmed working as alternative and kept as a possible later optimization. Marked P0-S4 concluded. Kept P0 gate open pending owner confirmation.
- Recorded Owner decision D15 replacing D11: folder name = HackerRank problem slug (`<folder>`), placed directly at repo root (`<folder>/Solution.<ext>` and `<folder>/README.md`), `name_dir` optional setting (default empty).
- Set file naming to `Solution.<ext>` (capital S) for all languages (required for Java `class Solution` compatibility); multiple languages sit side by side in the problem folder, listed in one `README.md`.
- Specified slug normalization and collision rules for D15:
  - If raw slug matches `^[a-z0-9][a-z0-9-]*$`, folder name is used as-is.
  - If raw slug does not match, normalize it (lowercase, replace `_` and `.` with `-`, collapse repeat hyphens, strip leading/trailing hyphens) and use as folder name.
  - Synced index tracks `raw slug -> folder name` mapping so renames never create duplicate folders.
  - If two distinct raw slugs normalize to the same folder name, refuse with visible error `COLLISION_SLUG_NORMALIZATION`.
  - Added unit test requirements for normalization and collision in QUALITY §2.
- Hardened D15 path-safety model across PLAN, QUALITY, and TRACKER:
  - Validated `name_dir` segment by segment with the same slug rule (`^[a-z0-9][a-z0-9-]*$`), no dots, no `..`, no empty segments, max depth 2.
  - Replaced "directory containing only our files" with checking the first-line comment `<!-- generated by HackerSync -->` in the problem's `README.md` plus the `synced` index.
  - Tested all slugs in `tests/fixtures/hackerrank/` against `^[a-z0-9][a-z0-9-]*$` (all 8 unique challenge slugs match 100%, 0 mismatches).
- Preserved README statement inclusion rule: statement only for private repos by default (`includeStatement`: `auto` | `always` | `never`).
- Noted on P0-T4: Open Question 5 (AMO listed vs unlisted) remains open until P8.
- Concluded P0-S1 (accepted with caveat: HackerRank page normal behavior not recorded; mandatory byte-identical pass-through test added to P3-T3 and manual submission check to P3-T9).
- Concluded P0-S2 (accepted, repo scope deferred to P2-T9; GitHub App (fine-grained Contents read/write) comparison deferred to P7, added task P7-T9).
- Concluded P0-S3 (verified) and P0-S4 (concluded). Marked P0 gate verified upon owner approval.
Verified:
- Empirical evidence recorded in ADR-0001, ADR-0002, ADR-0003, ADR-0004, `hackerrank-api-notes.md`, PLAN §7, and TRACKER.md.
- P0 completed and pushed in commits `89e0f06` (docs, scripts, tests) and `4d42f6b` (spikes).
Next: Await owner Phase 1 message to begin Phase 1 scaffold & tooling.

### 2026-11-02 — session 4
Worked on: P0-S1..S4 spike construction (`spikes/`), dry-run validation, README runbooks
Done:
- Built Spike 1 (`spikes/s1-filter-response-data`): strict pass-through `filterResponseData` (`filter.write` inside `filter.ondata`, fail-safe `filter.disconnect` on error), cookie-only background `fetch` check (`credentials: 'include'`, zero `x-csrf-token`), popup diagnostics, README with exact test steps on HackerRank practice problems.
- Built Spike 2 (`spikes/s2-github-device-flow`): RFC 8628 GitHub Device Authorization Grant using OAuth App client ID `Ov23liq07czKZzdMe8yA` with zero client secret, polling with `slow_down` support, token saved strictly in temporary add-on's `storage.local` (never logged, printed, or committed), `GET /user` verification, empirical observation of `hasExpiresIn` and `hasRefreshToken` to confirm non-expiring behavior.
- Built Spike 3 (`spikes/s3-mv2-event-page-alarms`): MV2 non-persistent background event page (`persistent: false`), top-level synchronous `browser.alarms.onAlarm` listener, ephemeral session ID tracking to prove in-memory state destruction upon event page suspension/termination in `about:debugging`, automatic alarm wake-up and state resumption from `browser.storage.local`.
- Built Spike 4 (`spikes/s4-git-commit-and-bootstrap`): GitHub Git Data REST API committer (5-step atomic commit of 2 files, `force: false` hardcoded), automatic empty-repo bootstrap via Contents API (`PUT /repos/:owner/:repo/contents/README.md`), GraphQL `createCommitOnBranch` comparison engine with `expectedHeadOid`, dry-run simulator; strictly NOT RUN pending owner creation of a dedicated sandbox test repository.
- Each spike provided with dedicated README covering exact Firefox run steps (`about:debugging` / `web-ext run`), test safety guardrails, and precise reporting checklists.
- Recorded Open Question 2 resolved with Client ID `Ov23liq07czKZzdMe8yA`. Marked P0-S1, P0-S2, and P0-S3 as "awaiting owner test"; marked P0-S4 as "awaiting sandbox repo".
Verified:
- Spikes conform 100% to zero-secret policies (no tokens in code, git, or console output).
- Spikes never touch real user repositories.
- Zero scripted HackerRank traffic (spikes only observe user's own browser session without modifying page traffic).
Decisions:
- Spikes S1–S4 implemented as independent throwaway MV2 extensions for empirical testing before starting Phase 1.
Next: Await owner test reports for Spikes S1, S2, and S3; await owner sandbox repo creation for Spike 4.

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
