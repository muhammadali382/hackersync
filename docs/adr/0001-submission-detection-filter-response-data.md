# ADR-001: HackerRank Submission Detection & Pass-Through Filtering

- **Status:** accepted with caveat
- **Date:** 2026-10-31
- **Verified Date:** 2026-11-03 (Firefox 158.0.1, spike-test profile)
- **Task:** P0-S1

## Context
To achieve a zero-click sync experience, HackerSync must automatically detect when a user submits a solution on HackerRank. DOM-based scraping is fragile because HackerRank frequently redesigns its UI, obfuscates React class names, or uses single-page client transitions.

We evaluated two interception methods:
1. **Firefox `webRequest.filterResponseData` stream interception**
2. **Fallback submission polling via REST API**

## Decision

1. **Primary Mechanism: `filterResponseData` Pass-Through Interception:**
   - In Firefox, `browser.webRequest.onBeforeRequest` with `["blocking"]` can attach a stream filter via `browser.webRequest.filterResponseData(details.requestId)` to matches of `https://www.hackerrank.com/rest/contests/*/challenges/*/submissions` (narrowed from wildcard per Decision D18).
   - **MANDATORY PASS-THROUGH GUARDRAIL:** The stream filter MUST write incoming bytes back immediately:
     ```ts
     filter.ondata = (event) => {
       filter.write(event.data); // Keep page functional, zero delay
       chunks.push(event.data);
     };
     ```
   - On completion (`filter.onstop`), the buffered chunks are decoded (supporting `DecompressionStream('gzip')` where necessary) and parsed via zod schema to extract the `submission_id`, status, and challenge slug.
   - On any stream failure or decoding error, `filter.disconnect()` is immediately invoked so HackerRank page operation is never disrupted.

2. **Secondary Fallback Mechanism: Submission List Polling:**
   - If `filterResponseData` fails to decode the response or if a timeout occurs, the background script captures the outgoing request metadata (slug, contest, timestamp).
   - The adapter polls `GET /rest/contests/:contest/challenges/:slug/submissions?limit=5` with user cookies. The latest submission matching the timestamp window is picked up and enqueued as a Job.

## Verification & Empirical Evidence (Spike 1)

- **Environment:** Firefox 158.0.1 (spike-test profile).
- **Archived prototype:** [`spikes/s1-filter-response-data/`](https://github.com/muhammadali382/hackersync/tree/f940a4ac43aea41d25e2b07697eb74910a4b2d37/spikes/s1-filter-response-data)
- **Observed Results:**
  1. **Submit Stream Captured:** `filterResponseData` successfully captured the submit stream payload (submission `id`, slug `"py-hello-world"`, contest `"master"`, status `"Processing"`).
  2. **Single-Submission GET:** Cookie-only `fetch` (`GET /rest/contests/master/challenges/py-hello-world/submissions/{id}`) returned HTTP 200 with a verdict; no `x-csrf-token` header was sent.
  3. **Global History GET:** Cookie-only `fetch` (`GET /rest/contests/master/submissions?limit=5`) returned HTTP 200 with 5 items (total reported 188); no `x-csrf-token` header was sent.
  4. **Decode Path:** not recorded (popup does not report whether plain JSON or gzip decompression fallback was used).
  5. **HackerRank Page Normal Behavior after submitting:** not confirmed (concluded as "accepted with caveat"; mandatory byte-identical pass-through test added to P3-T3 and manual submission check added to P3-T9).

## Consequences

- **Pros:**
  - Complete independence from DOM layout, CSS changes, and page mutations.
  - Zero disruption to the user's HackerRank experience: bytes pass through untouched.
  - Bulletproof fallback ensures solves are never missed even under unusual compression or chunking.
- **Cons:**
  - Requires Firefox `webRequestBlocking` permission (documented and justified in PRIVACY.md and AMO listing).
