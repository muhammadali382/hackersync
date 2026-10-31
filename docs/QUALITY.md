# HackerSync — Verification, Testing & Guardrails

Companion to `PLAN.md`. Everything here is a requirement, not a suggestion. A task is not done until its verification is done (see `AGENT_SPEC.md` §5).

---

## 1. Test strategy

| Layer | Scope | Tools | Runs |
|-------|-------|-------|------|
| Unit | `core/` pure logic: pathing, slugify, README renderer, hashing, language map, job reducer, retry/backoff | Vitest | every commit |
| Contract | HackerRank zod schemas vs sanitized fixtures; GitHub client vs recorded responses | Vitest + MSW | every commit |
| Integration | Orchestrator + adapters + fake `platform/` ports (in-memory storage/alarms) | Vitest + MSW | every commit |
| Component | React screens in every state | React Testing Library + axe | every commit |
| E2E (Firefox) | Real Firefox with the built add-on against **local mock servers** for HackerRank and GitHub | Selenium WebDriver + geckodriver (install add-on as temporary) | CI nightly + before release |
| Manual smoke | Real Firefox, real accounts, throwaway repo | Checklist §6 | each phase gate + release |
| Static | Types, lint, import boundaries, `web-ext lint`, dependency audit, secret scan | tsc, ESLint, web-ext, npm audit, gitleaks | every commit |

Notes:
- Playwright's Firefox does not load WebExtensions in a supported way; use Selenium + geckodriver (or `web-ext run` for manual work). **VERIFY** current support before changing this.
- E2E uses a dev-only build flag that points base URLs at `http://127.0.0.1:<port>` mock servers. That flag must be compiled out of release builds (asserted by a build test).

### Coverage and quality bars
- `core/` line and branch coverage ≥ 90%. Adapters ≥ 80%. UI: every state has a test; coverage not enforced.
- Zero `any` in `core/`. No skipped tests without a tracked reason in `TRACKER.md`.
- Tests are deterministic: inject clock and RNG; no real timers or network.

---

## 2. Required test cases (minimum set)

### Core
- Slugify and path building: unicode titles, very long titles, reserved names, `..`, absolute paths, trailing dots, case collisions. Paths can never escape `<name_dir>/`.
- Hash is stable across CRLF/LF, trailing whitespace, BOM; changes when code, language, or template version changes.
- README is byte-identical for identical input; handles missing fields (no difficulty, empty statement).
- Language map: every known id, unknown id → `.txt` + warning.
- Job reducer: every legal transition; illegal transitions rejected; terminal states never leave.
- Backoff: bounds, jitter range, `Retry-After` honored, max attempts.

### HackerRank adapter
- Parse every fixture variant (accepted, wrong answer, compile error, timeout, partial score).
- Schema drift: missing/renamed field → `ADAPTER_SCHEMA_MISMATCH` with the endpoint name, **no partial output**.
- Detection: response stream passes through byte-for-byte unchanged (compare input vs output); gzip/chunked; listener error never breaks the page.
- Assessment guard: practice vs contest vs company test URLs; unclassifiable → skipped (fail closed).
- Not logged in (401/redirect) → `NEEDS_HR_LOGIN`.

### GitHub adapter
- Device flow: pending, `slow_down` (interval grows), expired, denied, success.
- Commit: happy path (one commit, N files); empty repo bootstrap; ref race (409/422) → rebuild and succeed; token revoked (401) → `NEEDS_AUTH`; repo deleted/renamed (404); rate limit with `Retry-After`; 5xx; network offline.
- Never sends `force: true`; never issues a delete; every written path starts with `<name_dir>/`.

### Pipeline (integration)
- Accept → files in repo, one commit, history entry, notification.
- Same solution twice → no second commit.
- Same problem, new code → one new commit, same folder.
- Same problem, second language → second code file, README updated, one commit.
- Wrong answer → nothing pushed.
- **Kill the background page** at each state boundary → on restart the job resumes and the final repo state is correct with no duplicates.
- Offline during push → queued, later succeeds after "online".
- Paused setting → jobs detected but held; resume flushes them in order.
- Two submissions at once → serialized pushes, both land.

### Bulk import
- 250 mock solutions → batched commits (e.g. ≤25 problems/commit), throttled, progress accurate.
- Kill mid-import → resumes from cursor without duplicates.
- Partial failure → failed items listed and individually retryable.

### UI
- Onboarding: each step's loading/error/success states, device code expiry and refresh, public-repo warning, back/forward, resume after closing the tab.
- Popup: not connected, connected idle, syncing, last-5 list empty and full, attention banner, paused.
- Options: validation, template live preview, reset data confirmation.
- Accessibility: axe has zero serious/critical violations; full keyboard path through onboarding; focus management in dialogs; reduced motion.

---

## 3. Fixture policy
- Fixtures are recorded from the owner's own account via DevTools/HAR **once**, then sanitized by `scripts/sanitize-fixtures` (removes cookies, CSRF tokens, user ids, emails, hostnames of private resources, and replaces solution code with neutral samples).
- Never commit raw HAR files. Never commit tokens. CI runs `gitleaks` and a test that greps fixtures for patterns (`gh[pous]_`, `Bearer `, `Set-Cookie`, `_hrank_session`, emails).
- Each fixture file has a header comment: source endpoint, date recorded, and the schema version it satisfies.
- When HackerRank changes: add the new fixture next to the old one, update the zod schema to accept both if still possible, and note the date in `TRACKER.md`.

---

## 4. Guardrails

### 4.1 Security
- Tokens only in `storage.local`, read only by background. Never in `storage.sync`, URLs, logs, error messages, messages to UI/content scripts, or crash reports.
- Logger redacts by key (`token`, `authorization`, `cookie`, `code`, `csrf`) and by pattern (GitHub token prefixes). Unit-tested.
- No `eval`, `new Function`, remote scripts, inline scripts, or `innerHTML` with unsanitized data. Statement HTML is sanitized before Markdown conversion; Markdown is never rendered as HTML in the extension UI without sanitizing.
- Content script is passive: it only receives status messages and renders text via `textContent` in Shadow DOM. It never receives tokens or solution code.
- Runtime message handlers validate the sender (`sender.id === browser.runtime.id`) and the payload (zod).
- Minimal permissions; any new permission requires a decision-log entry in `TRACKER.md`.
- Dependencies: pinned versions, lockfile committed, `npm audit` in CI, no postinstall scripts from untrusted packages, minimal dependency count.
- Webrequest handling is **observe-and-pass-through**: never modify, delay, or block page traffic; always `disconnect()` the filter on any error.

### 4.2 Privacy
- No analytics, telemetry, or third-party network calls. The only hosts contacted: `hackerrank.com`, `api.github.com`, `github.com`.
- Private repo is the default; creating a **public** repo or selecting a public repo requires an explicit confirmation explaining that solutions become public.
- Assessment guard on by default and **fail closed** (see `PLAN.md` §8).
- Statement included only per `includeStatement` rule.
- "Reset data / Disconnect" removes token, settings, queue, and history locally; the UI says how to revoke the OAuth grant on GitHub.
- `PRIVACY.md` states exactly what is read, stored, and sent.

### 4.3 Data integrity (user's repo is sacred)
- Never force-push, never rewrite history, never delete files, never touch paths outside `<name_dir>/`.
- Verify the authenticated user can push before the first commit.
- Idempotent writes; identical content never creates a commit.
- If the remote branch moved, rebase the tree on the new head; never overwrite blindly.
- Never overwrite a file in `<name_dir>` that the extension did not create unless it matches the expected path for the same problem and language.

### 4.4 Resilience
- Persist every job transition before its side effect. Survive background unload, browser restart, offline, and token expiry.
- Bounded retries with jitter; no infinite loops; no tight polling (min interval and total cap per submission).
- One failing job never blocks the queue; failures are visible with a retry action.
- Schema validation failures degrade to a clear message plus a "Copy diagnostics" action instead of silent breakage.

### 4.5 Compliance and good citizenship
- Only the logged-in user's own data, via their own session, read-only on HackerRank.
- Rate-limit all HackerRank calls (small delays, concurrency 1, backoff on 429).
- Store listing and README say plainly that the extension uses non-public endpoints, is unofficial, and is not affiliated with HackerRank or GitHub.
- Respect third-party licenses; keep a `THIRD_PARTY_NOTICES` file.

### 4.6 UX guardrails
- Never block, slow, or alter the HackerRank page. Toast must not steal focus.
- Never show raw errors; map to the taxonomy below with a next action.
- Destructive actions (reset data, disconnect, cancel import) need confirmation.
- No notification spam: one per sync, coalesced during bulk import.

---

## 5. Error taxonomy (user-facing code → meaning → action)

| Code | Meaning | Retry | User action |
|------|---------|-------|-------------|
| `NEEDS_HR_LOGIN` | HackerRank session missing/expired | no | "Log in to HackerRank" |
| `NEEDS_AUTH` | GitHub token missing/revoked | no | "Reconnect GitHub" |
| `REPO_MISSING` | Repo/branch not found or no push access | no | Open settings → pick repo |
| `ADAPTER_SCHEMA_MISMATCH` | HackerRank response shape changed | no | "Copy diagnostics" + update extension |
| `RATE_LIMITED` | GitHub/HackerRank limit | yes (honor header) | none, shows ETA |
| `NETWORK` | Offline/timeouts/5xx | yes | none |
| `REF_CONFLICT` | Branch moved during push | yes (rebuild) | none |
| `SKIPPED_ASSESSMENT` | Looks like a company test | no | Info + override setting |
| `UNSUPPORTED_LANGUAGE` | Unknown language id | no (saved as `.txt`) | Info |
| `UNKNOWN` | Unexpected | limited | "Copy diagnostics" |

---

## 6. Manual smoke checklist (real Firefox, throwaway repo, owner's account)

Run at every phase gate that touches runtime behavior, and before release.
1. Fresh profile → install temporary add-on → onboarding completes → repo created private.
2. Solve a practice problem (Accepted) → toast appears → one commit with two files in `<name_dir>/<slug>/` → README renders correctly on GitHub.
3. Submit a wrong answer → nothing pushed.
4. Re-submit identical accepted code → no new commit.
5. Solve in a second language → second code file added.
6. Disable network, solve, re-enable → job syncs automatically.
7. `about:debugging` → "Stop"/restart background (or restart Firefox) mid-sync → job completes once.
8. Revoke the OAuth grant on GitHub → next solve shows "Reconnect" → reconnect → queued job syncs.
9. Open a company-style assessment (if available to the owner) → skipped with message.
10. Import past solutions → progress, pause, resume.
11. Popup, options, onboarding: keyboard-only pass; dark mode; 200% zoom.
12. Check the browser console and extension diagnostics: no tokens, no solution code in logs.

---

## 7. CI pipeline (`.github/workflows/ci.yml`)
1. Install (lockfile frozen) → typecheck → lint (incl. import boundaries) → unit/contract/integration/component tests with coverage thresholds.
2. Build → `web-ext lint` → build test (dev flag absent, no `eval`, size budget) → secret scan → `npm audit`.
3. Nightly: Firefox e2e vs mock servers.
4. Release job (manual): build → `web-ext sign` with AMO credentials from CI secrets → attach XPI to release.

Performance budgets: popup JS ≤ 250 KB gzip, background ≤ 150 KB gzip, popup interactive < 150 ms from cache, sync pipeline overhead (excluding network) < 50 ms.

---

## 8. Definition of Done

**Task:** code + tests written and passing, types/lint clean, relevant docs updated, `TRACKER.md` updated, no new warnings, guardrails §4 respected.

**Phase:** all tasks done, exit gate in `PLAN.md` §11 verified with evidence (test output or smoke checklist notes), risks and decisions updated, owner has been told what changed.

**Release (v1.0):** all phases P0–P8 done, smoke checklist fully passed on release Firefox, signed XPI installs, `PRIVACY.md` and listing text reviewed, version and changelog set, known issues documented.
