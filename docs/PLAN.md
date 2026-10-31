# HackerSync — Project Plan & Architecture

> Working name: **HackerSync** (placeholder). Do not put "HackerRank" in the final add-on name or icon (trademark / AMO review risk). Check the name before publishing.
> Companion docs: `AGENT_SPEC.md` (how the agent works), `QUALITY.md` (testing + guardrails), `TRACKER.md` (live progress).
> Items marked **VERIFY** are facts that must be confirmed against the live site, live API, or current MDN/GitHub docs before relying on them. Never guess them.

---

## 1. Vision and scope

**One sentence:** A Firefox extension that, when the user gets an *Accepted* verdict on a HackerRank practice problem, commits the solution and a README for that problem to a folder in the user's GitHub repo, with no manual steps and no third-party services.

### Goals
- G1. Automatic push on Accepted submission, one clean commit per problem.
- G2. Output per problem: a code file and a `README.md` in `<name_dir>/<problem-folder>/`.
- G3. No backend, no third-party sync service, no secrets shipped in the extension.
- G4. Firefox first (Firefox-specific APIs allowed and encouraged).
- G5. React-based UI with a polished onboarding, popup and settings experience.
- G6. Never lose a solve: persistent queue with retries.
- G7. Bulk import of past accepted solutions.

### Non-goals (v1)
- Other platforms (LeetCode, Codeforces), Chrome/Safari builds, a hosted web dashboard, team features, stats/streak analytics, AI-written explanations.
- Anything that reads other users' data or scrapes HackerRank beyond the logged-in user's own submissions.

### Assumptions (confirm with the owner if any is wrong)
- "Frontend on React for web" means the extension UI (popup, options, onboarding) is built with React. A separate hosted website is out of scope.
- The `<name_dir>` is user-configurable, default `HackerRank`.
- The owner will register the GitHub OAuth App themselves (the agent cannot).

---

## 2. Key decisions (ADR summary)

| ID | Decision | Rationale | Revisit if |
|----|----------|-----------|-----------|
| D1 | Manifest V2, non-persistent background page (event page) | Mature `webRequest` + `filterResponseData` support in Firefox; MV2 still supported. Code must still survive the page being unloaded. | Mozilla announces MV2 removal. Keep manifest generation in one file to ease migration to MV3 (event pages). |
| D2 | Detect submissions via `webRequest` (`onBeforeRequest`, blocking) + `filterResponseData` to read the submission POST response; fallback = poll the submissions list for that challenge | Independent of page DOM, which changes often | Spike P0 shows HackerRank streams/encodes responses in a way that breaks this |
| D3 | GitHub **Device Flow** (OAuth App, Device Flow enabled) | No client secret in the extension, good UX | GitHub changes device flow rules. Fallback: fine-grained PAT entry |
| D4 | Commit via Git Data REST API behind a `Committer` interface (get ref → get commit → create tree with inline `content` → create commit → update ref, `force:false`). GraphQL `createCommitOnBranch` is evaluated in spike P0-S4 as an alternative | One commit with N files, no force push, simple | Spike shows GraphQL is clearly better (atomic, `expectedHeadOid`, verified commits) |
| D5 | Tokens only in `browser.storage.local`; never `storage.sync` | `sync` leaves the device | Never |
| D6 | React 18 + TypeScript (strict) + Vite (multi-page) + Tailwind | Fast build, strict types, easy a11y | — |
| D7 | Hexagonal layout: pure `core/`, I/O in `adapters/`, browser APIs behind `platform/` | Core is unit-testable without a browser | — |
| D8 | All external JSON validated at the boundary with `zod` | HackerRank endpoints are undocumented; drift must produce a clear error, not corrupt output | — |
| D9 | Default to a **private** repo; **assessment guard** on by default (see §8) | Company hiring tests are confidential; leaking them can harm the user | User explicitly opts out per setting |
| D10 | Problem statement included in README only if repo is private (setting: `auto`/`always`/`never`) | Statements are HackerRank's content | Legal review says otherwise |

---

## 3. UX design

### Principles
Zero-config after onboarding. Never block the user's HackerRank work. Always tell the user what happened (sync success, queued, needs attention). Errors are actionable ("Reconnect GitHub"), never raw stack traces.

### Screens
1. **Onboarding (full tab, 4 steps, resumable)**
   1. Welcome + what it does + privacy summary (what is read, where it goes).
   2. Connect GitHub: show device code + "Open GitHub" button, live polling state, expiry countdown, retry.
   3. Choose repo: pick existing / create new (default private) + branch. Show a plain-language warning if public.
   4. Folder & preferences: `name_dir`, folder template, README options, live **preview** of the resulting tree and commit message. Finish → optional "Import past solutions".
2. **Popup (320–360 px)**: status header (Connected as @user → repo/branch), pause toggle, "Sync now / Import", last 5 syncs (title, language, time, link to commit), queue/attention banner with one-click action.
3. **Options (full tab)**: Account, Repository, Output (templates with preview), Behavior (assessment guard, include statement, languages to skip), Advanced (diagnostics export, reset data), About/privacy.
4. **In-page toast** on hackerrank.com (Shadow DOM so site CSS cannot interfere): "✓ Synced *Two Sum* to GitHub" with "View commit". States: syncing, success, queued, needs attention. Auto-dismiss, dismissable, `aria-live="polite"`.
5. **Toolbar badge**: spinner/number while syncing, ✓ briefly on success, `!` when attention needed.
6. **Import screen**: scan → counts → confirm → progress bar with pause/cancel, per-batch results, resumable.

### UX requirements
- Keyboard-navigable, visible focus, WCAG AA contrast, `prefers-reduced-motion` respected, light/dark by system.
- Every async action has loading, empty, success, error states (all designed, all tested).
- All strings in one `messages` module (i18n-ready, English only in v1).
- Popup opens in under 150 ms from cached state (read from storage, no network on open).

---

## 4. Architecture

### 4.1 Runtime contexts
```
┌──────────────────────── Firefox ─────────────────────────┐
│                                                           │
│  hackerrank.com tab                                       │
│   └─ content script (toast only, Shadow DOM)              │
│            ▲  runtime messages (typed)                    │
│            │                                              │
│  Background (event page)  ◄──────────────────┐            │
│   ├─ listeners (webRequest, alarms, messages)│            │
│   ├─ Orchestrator (job pipeline)             │ runtime    │
│   ├─ Scheduler (alarms-based retry/poll)     │ messages   │
│   └─ adapters: hackerrank, github            │            │
│            ▲ storage.local (source of truth) │            │
│  Popup / Options / Onboarding (React) ───────┘            │
└───────────────────────────────────────────────────────────┘
        │ fetch (cookies)               │ fetch (Bearer token)
        ▼                               ▼
   hackerrank.com REST            api.github.com / github.com
```

Rules:
- The background page is the **only** place that talks to HackerRank and GitHub and holds tokens. UI and content scripts never see the token.
- The background can be unloaded at any time: **all state lives in `storage.local`**; in-memory state is a cache only. Use `browser.alarms` (not `setTimeout`) for anything longer than a few seconds.
- Webrequest listeners are registered synchronously at top level of the background script.
- UI reads state from storage and subscribes with `storage.onChanged`; it sends commands as typed messages.

### 4.2 Job pipeline (state machine)
Each solved submission becomes a persisted **Job**.

```
DETECTED ─► AWAITING_VERDICT ─► ACCEPTED ─► FETCHING ─► BUILDING ─► PUSHING ─► DONE
                │                                │           │          │
                ├─► REJECTED (terminal, skipped) │           │          ├─► RETRY_WAIT ─► (back to failing step)
                ├─► SKIPPED_ASSESSMENT (terminal)│           │          ├─► NEEDS_AUTH (user action) ─► resume
                └─► TIMED_OUT ─► RETRY_WAIT      └──────────►└─► FAILED_PERMANENT (terminal, visible, retryable by user)
```
- Transitions are written to storage **before** the side effect they gate, and side effects are idempotent (see dedupe).
- Retry policy: exponential backoff with jitter (e.g. 15 s → 1 min → 5 min → 30 min → 2 h, max 8 attempts), honoring `Retry-After`. Auth errors do not retry; they move to `NEEDS_AUTH`.
- A single **push lock**: GitHub pushes are serialized (one in flight) to avoid non-fast-forward races. On a 409/422 ref conflict, refetch head and rebuild the tree (bounded retries).

### 4.3 Sync sequence (happy path)
1. User submits on HackerRank. `onBeforeRequest` matches the submission POST; a `filterResponseData` stream **passes bytes through unchanged** while a copy is buffered; on completion the submission id (and challenge slug) is parsed (zod). Enqueue `Job(DETECTED)`.
2. Poll the submission status with backoff until final. Not accepted → `REJECTED`.
3. Assessment guard check (§8). Fail → `SKIPPED_ASSESSMENT`.
4. Fetch submission (code, language, metadata) and challenge (title, difficulty, domain/track, statement HTML).
5. Build files: `solution.<ext>`, `README.md` (HTML→Markdown via `turndown`, sanitized).
6. Dedupe: compute `sha256(normalized code + language + slug + templateVersion)`; skip if it equals the last synced hash for `(slug, language)`. If the index is missing, compare git blob SHAs with the remote file.
7. Commit via `Committer`. Record `{commitSha, url}` in the synced index. Notify toast + badge. Job → `DONE`.

### 4.4 Module map and ports
```
core/        pure TypeScript, zero browser/network imports
  domain.ts        types: Submission, Challenge, Job, SyncRecord, Settings
  pathing.ts       folder/file naming, slugify, collision rules, path-safety
  languages.ts     HackerRank language id → { ext, label }
  readme.ts        README renderer (template + metadata)
  hash.ts          normalization + sha256
  jobs.ts          job state machine (pure reducer)
  retry.ts         backoff/jitter policy
  errors.ts        typed error taxonomy (see QUALITY.md)
adapters/hackerrank/
  client.ts        HTTP calls (cookies via credentials:"include")
  schema.ts        zod schemas, one per endpoint (single place to fix drift)
  detect.ts        webRequest/filterResponseData detection + fallback
  normalize.ts     API payload → core domain types
adapters/github/
  auth.ts          device flow (start, poll, slow_down, expiry)
  api.ts           thin typed REST client (rate-limit aware)
  committer.ts     Committer interface + GitDataCommitter (+ bootstrap empty repo)
platform/          the only code that touches browser.*
  storage.ts  alarms.ts  notifications.ts  messaging.ts  badge.ts  tabs.ts
background/
  index.ts         wiring + top-level listeners
  orchestrator.ts  runs the pipeline using ports
  scheduler.ts     alarm-driven retry and polling
content/toast.ts   Shadow DOM toast
ui/                React apps: popup, options, onboarding, shared components/hooks
shared/            message contracts, constants, redacting logger
```
Dependency rule: `core` ← `adapters` ← `background`; `ui` depends only on `shared` and `platform/messaging|storage`. Enforce with an ESLint import-boundary rule.

---

## 5. Data model (`storage.local`)

| Key | Shape | Notes |
|-----|-------|-------|
| `schemaVersion` | number | Migrations run on startup |
| `auth` | `{ token, tokenType, scope, login, avatarUrl, obtainedAt }` | Only readable by background code paths. Redacted in logs. |
| `settings` | `{ repo:{owner,name,branch,private}, nameDir, folderTemplate, fileTemplate, commitTemplate, includeReadme, includeStatement:'auto'\|'always'\|'never', assessmentGuard:boolean, paused:boolean, skipLanguages:string[] }` | Validated with zod on load, defaults filled |
| `jobs` | `Record<jobId, Job>` | Pruned: terminal jobs kept 30 days / last 200 |
| `synced` | `Record<"slug::lang", { hash, commitSha, commitUrl, path, at }>` | Dedupe index |
| `history` | `Array<{ id, title, lang, at, status, commitUrl? }>` (cap 200) | Popup list |
| `import` | `{ state, cursor, total, done, failed[] }` | Resumable bulk import |
| `diagnostics` | ring buffer of redacted log lines (cap ~500) | For "Copy diagnostics" |

---

## 6. HackerRank adapter specification

HackerRank's endpoints are internal and undocumented, so this adapter is the highest-risk part of the project.

**Phase 0 must produce `docs/hackerrank-api-notes.md`** containing, from recorded real traffic (HAR) with the owner's own account:
- Exact URL, method, headers (CSRF requirements), request and response shape of: submit, submission status/poll, fetch submission (code + language), fetch challenge (title, difficulty, statement, track/domain), list of past submissions (for import) and its pagination. **VERIFY** each.
- How practice (`master` contest slug) differs from contest and company assessment URLs, for the assessment guard.
- The language identifier list actually returned by the API.
- Whether responses to the submit POST can be read through `filterResponseData` (compression, chunking).

Interface the rest of the code depends on:
```ts
interface HackerRankClient {
  getSubmission(ref: SubmissionRef): Promise<Submission>;      // zod-validated
  getChallenge(slug: string, contest: string): Promise<Challenge>;
  listAcceptedSubmissions(cursor?: string): Promise<Page<SubmissionRef>>;
}
```
All fixtures are sanitized recordings stored in `tests/fixtures/hackerrank/` (see QUALITY.md §3).

---

## 7. GitHub adapter specification

- **Auth:** `POST https://github.com/login/device/code` then poll `POST https://github.com/login/oauth/access_token` (handle `authorization_pending`, `slow_down` (increase interval), `expired_token`, `access_denied`). Calls are made from the background page; this needs `https://github.com/*` host permission because these endpoints are not meant for browser CORS. **VERIFY** in P0-S2.
- **Scope:** an OAuth App needs `repo` (private repos) or `public_repo`. This is broad. Offer the narrowest that matches the repo visibility; document the trade-off. Evaluate a GitHub App (fine-grained Contents read/write) in P0-S2 as a later hardening step.
- **Repo operations:** list user repos, create repo (private default), validate push permission, read default branch.
- **Empty repo:** Git Data API fails on a repo with no commits. Bootstrap by creating an initial file via the Contents API, then continue.
- **Commit:** per D4. Never force. Never delete files. Only paths under `<name_dir>/` may be written (path-safety check in `pathing.ts`, asserted again in `committer.ts`).
- **Rate limits:** read `x-ratelimit-*` and `retry-after`; treat 403/429 with these headers as `RETRY_WAIT`, not failure. Throttle content-creating calls (secondary limits). **VERIFY** current numbers.
- **Error mapping:** 401 → `NEEDS_AUTH`; 404 on repo → `REPO_MISSING` (ask user); 409/422 ref race → rebuild and retry; 5xx/network → `RETRY_WAIT`.

---

## 8. Output specification

### Folder layout
```
<name_dir>/
  <problem-slug>/                (template default: "{slug}")
    solution.<ext>               (template default: "solution")
    README.md
```
Optional template variables: `{slug}`, `{title}`, `{difficulty}`, `{domain}`, `{language}`, `{date}`. Collision rule: same slug with different languages share a folder (`solution.py`, `solution.cpp`); one README per folder, listing all languages.

### README template (generated, deterministic)
```
# {title}

- **Platform:** HackerRank · **Difficulty:** {difficulty} · **Domain:** {domain}
- **Problem:** {url}
- **Languages:** {language list}
- **Last solved:** {date}

## Problem
{statement as Markdown — only if allowed by includeStatement + repo visibility}

## Solutions
- [`solution.py`](./solution.py) — Python 3
```
Generated by the extension; user edits are not preserved in v1 (state this in docs). Output must be byte-stable for identical input (needed for dedupe).

### Commit message default
`Add: {title} [{language}]` (updates use `Update:`).

### Language map
Seeded from the API list found in P0 (e.g. `python3→py`, `cpp14→cpp`, `java8→java`, `javascript→js`, `c→c`, `csharp→cs`, `go→go`, `rust→rs`, `kotlin→kt`, `swift→swift`, `ruby→rb`, `php→php`, SQL dialects→`sql`, `bash→sh`). Unknown language → `.txt` plus a diagnostics warning. **VERIFY** actual ids.

### Assessment guard (default on)
Sync only practice-context submissions. Skip and mark `SKIPPED_ASSESSMENT` for anything that looks like a company test, interview or private contest, determined from the URL pattern and API fields recorded in P0. If the context cannot be classified, **skip and tell the user** (fail closed). User may override per setting with a clear warning.

---

## 9. Repository structure

```
hackersync/
├─ docs/                       PLAN.md  QUALITY.md  AGENT_SPEC.md  TRACKER.md  hackerrank-api-notes.md  adr/
├─ src/
│  ├─ core/  adapters/  platform/  background/  content/  ui/  shared/
│  └─ manifest.ts              manifest generator (single source)
├─ tests/
│  ├─ unit/  integration/  component/  e2e/
│  ├─ fixtures/hackerrank/  fixtures/github/
│  └─ mocks/                   mock HackerRank + mock GitHub servers for e2e
├─ scripts/                    build, package, sign, sanitize-fixtures
├─ .github/workflows/ci.yml
├─ vite.config.ts  tsconfig.json  eslint.config.js  vitest.config.ts  package.json
└─ README.md  PRIVACY.md  CHANGELOG.md  LICENSE
```

### Manifest sketch (MV2)
```json
{
  "manifest_version": 2,
  "name": "HackerSync",
  "version": "0.1.0",
  "browser_specific_settings": { "gecko": { "id": "hackersync@<your-domain>" } },
  "permissions": [
    "storage", "alarms", "notifications",
    "webRequest", "webRequestBlocking",
    "*://*.hackerrank.com/*", "https://api.github.com/*", "https://github.com/*"
  ],
  "background": { "scripts": ["background.js"], "persistent": false },
  "content_scripts": [{ "matches": ["https://www.hackerrank.com/*"], "js": ["content.js"], "run_at": "document_idle" }],
  "browser_action": { "default_popup": "popup.html" },
  "options_ui": { "page": "options.html", "open_in_tab": true }
}
```
Notes: `webRequestBlocking` is **required** for `filterResponseData`. Declare `data_collection_permissions` as required by current AMO policy and describe it truthfully (**VERIFY** against current MDN/AMO docs; the extension sends user code only to GitHub at the user's direction). No `eval`, no remote code, no inline scripts.

---

## 10. Tech stack and tooling
TypeScript strict, React 18, Vite (multi-entry), Tailwind, zod, turndown (+ sanitizer such as DOMPurify before conversion), Vitest, React Testing Library, MSW, axe, Selenium WebDriver + geckodriver for Firefox e2e, `web-ext` (run, lint, build, sign), ESLint + Prettier, GitHub Actions CI.

---

## 11. Implementation phases (detail and live status in `TRACKER.md`)

| Phase | Goal | Exit gate (must be true to proceed) |
|-------|------|-------------------------------------|
| P0 Discovery & spikes | Replace every assumption with evidence | `hackerrank-api-notes.md` complete; sanitized fixtures saved; spikes S1–S4 conclude with an ADR each |
| P1 Scaffold & tooling | Buildable, lintable, loadable empty extension + CI | `web-ext lint` clean, loads in Firefox, CI green, import-boundary lint active |
| P2 GitHub integration | Auth, repo selection, single-commit push | Integration tests green vs mock GitHub; manual push to a throwaway repo succeeds |
| P3 HackerRank adapter | Reliable detect → verdict → fetch | Contract tests green on fixtures; manual run detects a real accepted submission |
| P4 Sync pipeline | Orchestrator, queue, retry, dedupe, README | Core coverage ≥ 90%; kill-background and offline tests pass; end-to-end on mocks green |
| P5 React UI | Onboarding, popup, options, toast, badge | Component tests + axe pass; all states designed; usability walkthrough done |
| P6 Bulk import | Resumable backfill | Import of 100+ mock solutions batches correctly and resumes after kill |
| P7 Hardening | Security, a11y, perf, diagnostics | Security checklist signed off; no secrets in logs; performance budgets met |
| P8 Release | Signed, listed, documented | `web-ext lint` clean, signed XPI installs on release Firefox, docs/privacy published |
| P9 Post-v1 | Backlog | Not started until v1 is stable for 2 weeks |

---

## 12. Risks

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|-----------|
| HackerRank changes internal API | High | High | zod boundary, single adapter, diagnostics, fixtures, polling fallback |
| `filterResponseData` cannot read the submit response | Med | Med | Fallback detection by polling submissions list (spike S1) |
| Background unloaded mid-job | High | Med | Persisted state machine, alarms, idempotent steps |
| User leaks assessment code publicly | Med | High | Private default, assessment guard (fail closed), warnings |
| GitHub rate/secondary limits during import | Med | Med | Batching, throttling, `Retry-After`, resumable import |
| OAuth scope too broad | Med | Med | Narrowest scope, clear disclosure, evaluate GitHub App |
| AMO review rejection | Low | Med | No remote code, truthful data declaration, clean lint, readable source |
| HackerRank ToS / content concerns | Med | Med | User's own session, read-only, rate-limited, statement gating, honest listing text |

---

## 13. Open questions for the owner
1. Final add-on name and `gecko.id` domain.
2. Who registers the GitHub OAuth App (owner) and what is its client id?
3. Default folder template: flat `{slug}` or grouped by domain `{domain}/{slug}`?
4. Is a bulk import of *all* history required for v1, or can it follow in v1.1?
5. Listed on AMO or self-distributed (unlisted)?
