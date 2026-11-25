# HackerRank API notes (evidence-based)

Source: 7 HAR recordings captured by owner (Firefox, 2026-10-31 / 2026-11-01): `raw-traffic.har`, `problem_page.har`, `problem_page_C++.har`, `history.har`, `errors.har`, `partial.har`, `other_language.har`.
Values below reflect empirical payload shapes. No user passwords, session cookies, CSRF tokens, or real user emails are recorded.
Status legend: **OBSERVED** = verified in HAR recordings · **UNKNOWN** = not yet observed in raw traffic (strict fail-closed boundary).

All endpoints are on `https://www.hackerrank.com`, return `application/json; charset=utf-8`, and send `x-csrf-token` header on API requests with session cookie credentials.

---

## 1. Submit (OBSERVED)
`POST /rest/contests/master/challenges/{slug}/submissions` → 200
- Request body (JSON): `{ code: string, language: string, contest_slug: "master", playlist_slug: "" }`
- Response `{ model, status: true }`. `model` is returned **immediately**, before judging, and contains:
  - `id` (number, submission id), `challenge_id`, `contest_id`, `hacker_id`
  - `language` (id string, e.g. `"pypy3"`, `"cpp"`, `"cpp20"`), `code` (submitted source code), `kind: "code"`
  - `status: "Processing"`, `status_code: 3`, `score: "0.0"`
  - `name` (challenge display title), `slug` and `challenge_slug` (e.g. `py-hello-world`, `cpp-hello-world`), `contest_slug: "master"`
  - `track { name, slug, track_name, track_slug }` → subdomain and domain (e.g. `Introduction/py-introduction` and `Python/python`)
  - `company: null`, `custom: false`, `is_custom: false`
  - `created_at` (ISO string), `created_at_epoch` (string)

**Consequence:** Reading this response via `filterResponseData` gives submission id, slug, title, language, code, and domain with zero DOM scraping.
- **Interception evidence (Spike 1, 2026-11-03, Firefox 158.0.1):** Submit stream captured (id, slug `"py-hello-world"`, contest `"master"`, status `"Processing"`). Decode path (plain JSON or gzip fallback): not recorded (popup does not show decode path).

---

## 2. Poll / fetch one submission (OBSERVED)
`GET /rest/contests/master/challenges/{slug}/submissions/{id}` → `{ model }`
Response fields: `id`, `status` (string verdict), `status_code`, `solved` (0/1), `score` (fraction string/number), `display_score` (points string/number), `progress`, `progress_states`, `compile_status`, `compile_message`, `testcase_status[]`, `testcase_message[]`, `live_status{live_message,…}`, `code`, `track{…}`, `next_challenge`.

### Verdict observations across all HAR recordings:
| Verdict (`status`) | `solved` | `score` | `compile_status` | `compile_message` | `testcase_message[]` sample |
|---|---|---|---|---|---|
| `Accepted` | 1 | `"1.0"` | 0 | `""` | `["Success", "Success", ...]` |
| `Wrong Answer` | 0 | `"0.0"` or `0.25` (partial) | 0 | `""` | `["Wrong Answer", "Success", ...]` |
| `Compilation error` | 0 | `"0.0"` | 1 | `"Solution.cpp:... error: ..."` | `[]` |
| `Terminated due to timeout`| 0 | `"0.0"` | 0 | `""` | `["Terminated due to timeout"]` |
| `Runtime Error` | 0 | `"0.0"` | 0 | `""` | `["Runtime Error"]` |
| `Processing` (in flight) | 0 | `"0.0"` | 0 | `""` | `[]` |

### Rules for Sync Pipeline:
- **Accepted gate:** Sync ONLY when `status === "Accepted"` **and** `solved === 1`.
- **Status code:** Do **not** rely on `status_code` as verdict (observed `status_code: 2` on both Accepted and Wrong Answer; `status_code: 1` on timeout and runtime error). The `status` string + `solved === 1` is authoritative.
- **In-flight polling:** Keep polling with exponential backoff while `status === "Processing"`.
- **Cookie-only authentication (OBSERVED, one session, one date: 2026-11-03, Firefox 158.0.1):** Single-submission GET (`/rest/contests/master/challenges/{slug}/submissions/{id}`) works with cookies only (`credentials: "include"`). Returned HTTP 200 with verdict; no `x-csrf-token` header sent. CSRF capture is a fallback only.

---

## 3. Challenge details & problem statement (OBSERVED from page HTML)
- **Source HAR & Entry:** `problem_page.har` Entry #73 / `problem_page_C++.har`.
- **Method & URL:** `GET https://www.hackerrank.com/challenges/cpp-hello-world/problem?isFullScreen=true` → HTTP 200 (HTML document).
- **Delivery mechanism:** Embedded in page HTML (script index 8, URL-encoded JSON). Located at:
  `community.challenges.challenge['master/cpp-hello-world'].detail`.
- **Parsing mandate:** Extension / adapter parsing MUST find the script by content (e.g. matching `%22community%22` and `%22challenges%22`), NOT by position or index, because script tag ordering shifts across deployments and page builds.
- **Nature of Response:** This is **not a standalone REST response**. In the recorded session, HackerRank server-rendered the challenge initial state directly into the HTML document.
- **Fixture representation:** [`tests/fixtures/hackerrank/challenge-details.json`](file:///home/aiml/Documents/hackersync/tests/fixtures/hackerrank/challenge-details.json) preserves the exact 100-key `detail` object directly with zero synthetic wrapping (`sourceType: "embedded_html_initial_state"`).
- **Problem Statement Placeholder:** To avoid committing copyrighted HackerRank problem text to git, `body_html` and `problem_statement` are masked with short neutral placeholders (`<p>Neutral problem statement placeholder for testing.</p>`), preserving string types and key structure.
- **Key fields in `detail`:**
  - `id` (number), `name` (string, e.g. `"Say \"Hello, World!\" With C++"`), `slug` (string, e.g. `"cpp-hello-world"`)
  - `difficulty` (number, e.g. `0.9`), `difficulty_name` (string, e.g. `"Easy"`, `"Medium"`, `"Hard"`)
  - `track`: `{ id, name: "Introduction", slug: "cpp-introduction", track_id: 13, track_name: "C++", track_slug: "cpp", domain_score: 0 }`
  - `body_html` (string, HTML), `problem_statement` (string, Markdown)
  - `languages` (string array of allowed language ids, e.g. `["cpp", "cpp14", "cpp20"]`)
  - `is_custom`: `false`, `company`: `null`, `contest_slug`: `"master"`

---

## 4. Submissions history lists (OBSERVED)

### 4.1 Per-challenge history
`GET /rest/contests/master/challenges/{slug}/submissions/?offset=0&limit=10` → `{ models: [...], total }`
Used for: fallback detection when submit response cannot be read, and per-problem sync checks.

### 4.2 Global submissions history (Bulk Import)
`GET /rest/contests/master/submissions?offset=0&limit=10` → `{ models: [...], total }`
Observed in `errors.har` entry 261.
Item fields:
- `id` (number, submission id)
- `challenge`: `{ name: string, slug: string }`
- `language`: string id
- `status`: string verdict (`"Accepted"`, etc.)
- `score`: string/number points
- `status_code`: number
- `created_at`: epoch timestamp number (e.g. `1793502270`)
- `hacker_id`, `time_ago`, `inserttime`
- *Note:* Does not contain code; bulk import must fetch each accepted submission by id (`/rest/contests/master/challenges/{slug}/submissions/{id}`) with rate limiting.
- **Cookie-only authentication (OBSERVED, one session, one date: 2026-11-03, Firefox 158.0.1):** Global history GET (`/rest/contests/master/submissions?limit=5`) works with cookies only (`credentials: "include"`). Returned HTTP 200 with 5 items (total reported 188); no `x-csrf-token` header sent. CSRF capture is a fallback only.
- **Scope (practice only or mixed):** Stays **UNKNOWN** (see Section 8.2).

---

## 5. Assessment guard evidence (OBSERVED)
Practice context observed:
- `contest_slug === "master"`
- `company: null`
- `custom: false` / `is_custom: false`
Rule for v1 (fail closed): sync only when `contest_slug === "master"`, `company` is null/absent, and `custom` / `is_custom` is false. Anything else (interviews, tests, private contests) is skipped (`SKIPPED_ASSESSMENT`).

---

## 6. Language IDs and File Extensions
Empirically observed in recordings:
| HackerRank Language ID | Observed In | Extension | Label |
|---|---|---|---|
| `pypy3` | `raw-traffic.har`, `history.har` | `.py` | PyPy3 / Python 3 |
| `cpp` | `errors.har`, `partial.har`, `problem_page.har` | `.cpp` | C++ |
| `cpp14` | `problem_page.har` (`detail.languages`) | `.cpp` | C++14 |
| `cpp20` | `other_language.har`, `problem_page.har` | `.cpp` | C++20 |

Any unknown language ID falls back to `.txt` with a diagnostic warning.

---

## 7. CSRF token source (OBSERVED)
Observed in `problem_page.har` initial state payload (`metadata.csrfToken`).
The browser includes this token in the `x-csrf-token` request header on all `/rest/` requests initiated by the page.
However, empirical observation (Spike 1, 2026-11-03, Firefox 158.0.1) confirmed that read-only GET requests (single submission and global history) work with cookies only; capturing `x-csrf-token` is a fallback only.

---

## 8. Still UNKNOWN (Gaps & Strict Fail-Closed Boundaries)
The following behaviors were **not** captured in any recorded traffic and must NOT be guessed or assumed:

1. **Company & Private Assessment Payload Shapes (UNKNOWN):**
   - The exact URL structure, request headers, and response payload of a company assessment test, interview room, or private contest are unrecorded.
   - *Design mandate:* Fail closed. If `contest_slug !== "master"` or `company !== null` or `is_custom !== false`, immediately classify as `SKIPPED_ASSESSMENT`.
2. **Global Submissions Scope (UNKNOWN):**
   - Does `GET /rest/contests/master/submissions` return only practice challenges or does it mix in private contest submissions if a user took an assessment?
   - *Status:* Stays **UNKNOWN**. Global history GET returned 5 items (total reported 188) in Spike 1, but whether assessment submissions appear in this list remains unverified.
   - *Design mandate:* Bulk import must inspect `contest_slug` and `company` on every item, filtering out anything that fails the assessment guard.
3. **Full Language Map (UNKNOWN):**
   - Only 4 language IDs have been observed (`pypy3`, `cpp`, `cpp14`, `cpp20`). IDs for Python 2/3 (non-pypy), Java, C#, Go, Rust, Kotlin, Swift, Ruby, SQL dialects, etc., have not been recorded.
   - *Design mandate:* Unrecognized language IDs must map to `.txt` and emit a diagnostics log warning.
4. **Rate Limits & Throttling (UNKNOWN):**
   - HackerRank rate limits, HTTP status codes on throttle (429 vs 403), and retry headers (`Retry-After`) have not been observed.
   - *Design mandate:* Conservative polling intervals with exponential backoff and jitter.
5. **Editorial & Solution Unlock Endpoints (UNKNOWN):**
   - `is_editorial_available` and `is_solution_unlocked` are present in `detail`, but editorial REST payload shapes remain unrecorded.

---

## 8a. Resolved since Phase 0 (OBSERVED, one session)

1. **CSRF Token Requirement for Background Fetch (OBSERVED / FALLBACK ONLY):**
   - Single-submission GET and global history GET work with cookies only (observed, one session, one date: 2026-11-03, Firefox 158.0.1). No `x-csrf-token` header was required or sent to obtain HTTP 200 responses.
   - *Design mandate:* Background fetch sends cookie credentials (`credentials: "include"`). CSRF token capture via `webRequest.onBeforeSendHeaders` is a fallback only.
2. **Standalone REST Challenge Details Endpoint (OBSERVED, with caveat):**
   - `GET /rest/contests/master/challenges/{slug}/` exists and returns `{ model, status: true }`.
   - *Evidence:* Observed in `history.har` entry 56 (`GET https://www.hackerrank.com/rest/contests/master/challenges/py-if-else/`).
   - *Shape comparison:* `model` contains 140 keys, including all key fields: `body_html`, `difficulty_name`, `track`, and `languages` are present. It shares 91 keys with `challenge-details.json` (100 keys); differences are language-specific starter template variations (49 extra templates in `model` vs 9 in `challenge-details.json`).
   - *Caveat:* Single-session observation; `history.har` was modified after recording (see Section 9). Per Decision D29 (P3-T1b), the adapter uses `GET /rest/contests/master/challenges/{slug}/` as primary source with embedded HTML initial-state parsing (script matched by content, never by index) as fallback. Sanitized fixture saved at [`tests/fixtures/hackerrank/challenge-details-rest.json`](file:///home/aiml/Documents/hackersync/tests/fixtures/hackerrank/challenge-details-rest.json).

---

## 9. Integrity caveat: `history.har` provenance (Risk R6)
`private/history.har` was rewritten on 2026-11-05 00:31 (owner did not edit it; all 120 entries are dated 2026-10-31 22:50-23:05 EDT). It holds no `GET /rest/contests/master/submissions` request. The global-history fixture (`submissions-global-list.json`) is attributed to `errors.har` entry #261. The identity-allowlist source "history.har entry 56" carries this same caveat. From now on, all files in `private/*.har` are treated as read-only and checksummed by the owner.
