# HackerRank API notes (evidence-based)

Source: one HAR recorded 2026-10-31/11-01 by the owner, Firefox, practice challenge `py-hello-world`, 3 submissions (2 Wrong Answer, 1 Accepted). Values below are shapes only; no ids, cookies or tokens are recorded here.
Status legend: **OBSERVED** = seen in the HAR · **UNKNOWN** = not yet captured, do not implement from guesses.

All endpoints are on `https://www.hackerrank.com`, return `application/json; charset=utf-8`, and the browser sent an `x-csrf-token` header on both POST and GET. Calls rely on the session cookie.

## 1. Submit (OBSERVED)
`POST /rest/contests/master/challenges/{slug}/submissions` → 200
Request body (JSON): `{ code: string, language: string, contest_slug: "master", playlist_slug: "" }`
Response `{ model, status: true }`. `model` is returned **immediately**, before judging, and already contains:
- `id` (number, the submission id), `challenge_id`, `contest_id`, `hacker_id`
- `language` (id string, e.g. `"pypy3"`), `code` (the submitted source), `kind: "code"`
- `status: "Processing"`, `status_code: 3`, `score: "0.0"`
- `name` (display title), `slug` and `challenge_slug` (e.g. `py-hello-world`), `contest_slug: "master"`
- `track { name, slug, track_name, track_slug }` → subdomain and domain, e.g. `Introduction/py-introduction` and `Python/python`
- `company: null`, `custom: false`, `is_custom: false`
- `created_at` (ISO string), `created_at_epoch` (string)

**Consequence:** reading this one response (via `filterResponseData`) gives submission id, slug, title, language, code and domain. No DOM scraping is needed.

## 2. Poll / fetch one submission (OBSERVED)
`GET /rest/contests/master/challenges/{slug}/submissions/{id}` → `{ model }` (same fields as above plus results)
Fields seen: `status` (string verdict), `status_code`, `solved` (0/1), `score` (fraction string), `display_score` (points string), `progress`, `progress_states`, `compile_status`, `compile_message`, `testcase_status[]`, `testcase_message[]`, `live_status{live_message,…}`, `code`, `track{…}`, `next_challenge`.

Verdict observations:
| status | solved | score | display_score |
|---|---|---|---|
| `Wrong Answer` | 0 | `"0.0"` | `"0.0"` |
| `Accepted` | 1 | `"1.0"` | `"5.0"` |
| `Processing` (POST response) | 0 | `"0.0"` | `"0.0"` |

Rules to follow until more samples exist:
- Verdict = the `status` **string**. Do **not** use `status_code` as the verdict: both the Wrong Answer and the Accepted submission showed `status_code` 2 at times, and one Wrong Answer showed 1. Its meaning is **UNKNOWN**.
- Treat as accepted only when `status === "Accepted"` **and** `solved === 1`. Keep polling while `status === "Processing"`.
- Types are inconsistent between endpoints (`created_at` is an ISO string here, an epoch number in the list). Use zod coercion per endpoint.
- Other verdict strings (compile error, runtime error, timeout, partial score) are **UNKNOWN**.

## 3. List submissions for one challenge (OBSERVED)
`GET /rest/contests/master/challenges/{slug}/submissions/?offset=0&limit=10` → `{ models: [...], total }`
Item fields: `id`, `status`, `language`, `score`, `created_at` (epoch number), `status_code`, `time_ago`, `challenge { name, slug }`, `hacker_id`, `inserttime`. The list does **not** include code (fetch by id).
Use: fallback detection if the submit response cannot be read, and per-problem history. Paging via `offset`/`limit`.

## 4. Other traffic seen
`/rest/contests/master/testcases/{id}/…` (test data, not needed). `/appgateway/unified/clickstream/…`, `metrics.hackerrank.com`, Google/Facebook/Twitter calls are analytics; ignore and never intercept.

## 5. Assessment guard evidence
Practice context observed: URL contains `/contests/master/`, body `contest_slug: "master"`, `company: null`, `custom: false`.
Rule for v1 (fail closed): sync only when `contest_slug === "master"` **and** `company` is null/absent **and** `custom` is false. Anything else (including missing fields) is skipped. The shape of a company test or private contest submission is **UNKNOWN**; capture one if the owner has access, otherwise rely on the strict rule above.

## 6. Language ids
Observed only `pypy3` (display "PyPy3") → extension `.py`. The full list is **UNKNOWN**. Seed the map conservatively, send unknown ids to `.txt` plus a diagnostics warning, and capture the languages endpoint or the language dropdown request to complete it.

## 7. Still to capture (blocking items)
1. **Challenge details**: difficulty and problem statement HTML. Reload `/challenges/py-hello-world/problem` with the Network tab already open and record the requests. UNKNOWN endpoint.
2. **Global submissions history** (needed for bulk import): open `https://www.hackerrank.com/submissions/all/` and record the request(s) and pagination. UNKNOWN.
3. **More verdicts**: one compile error, one runtime error, one timeout, and one partial-score problem (a harder problem where you get partial points).
4. **CSRF token source**: where the page gets `x-csrf-token` (cookie, `<meta>`, or an earlier response). Spike: test whether a background `fetch` with only the cookie succeeds; if not, capture the token by observing the user's own request headers with `webRequest.onBeforeSendHeaders` (never persist it beyond the session).
5. A **second language** submission (e.g. C++ or Java) to confirm ids and extensions.
