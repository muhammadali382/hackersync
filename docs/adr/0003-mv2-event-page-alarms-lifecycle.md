# ADR-003: MV2 Event Page Lifecycle & Alarms Scheduling

- **Status:** proposed, unverified
- **Date:** 2026-10-31
- **Task:** P0-S3

## Context
HackerSync runs as a Manifest V2 extension with a non-persistent background script (`"persistent": false`, i.e., an Event Page) as mandated by PLAN §2 (D1). Firefox unloads event pages after approximately 30 seconds of inactivity to conserve system memory and CPU.

HackerRank submission evaluation (queueing, compilation, running test cases) frequently takes between 10 to 60 seconds before reaching a final verdict (`Accepted`, `Wrong Answer`, etc.). Furthermore, GitHub sync retries with exponential backoff may require delays ranging from 15 seconds to several hours.

If standard JavaScript timers (`setTimeout`, `setInterval`) are used, the background page can be suspended or unloaded by Firefox mid-wait, causing sync jobs to hang indefinitely.

## Decision

1. **Top-Level Synchronous Listener Registration:**
   All event listeners (`browser.webRequest.onBeforeRequest`, `browser.alarms.onAlarm`, `browser.runtime.onMessage`, `browser.storage.onChanged`) must be registered synchronously in the root execution scope of `src/background/index.ts`. Listeners must never be registered dynamically inside async functions or promises, ensuring Firefox wakes the background script and routes events correctly.

2. **Alarm-Driven Polling & Retries:**
   - Use `browser.alarms` as the sole scheduling mechanism for delays and retry queues.
   - For short verdict polling cycles (< 1 minute), if the background page remains alive, a short interval check runs; if the background page unloads, an alarm (`hs-poll-<jobId>`) wakes the script to query the status.
   - For retry backoff, alarms (`hs-retry-<jobId>`) are scheduled with `when: Date.now() + backoffMs`.

3. **Persist-Before-Side-Effect State Machine:**
   - Every job transition (`DETECTED` → `AWAITING_VERDICT` → `ACCEPTED` → `FETCHING` → `BUILDING` → `PUSHING` → `DONE`) must be committed to `browser.storage.local` before initiating the network request.
   - On background script initialization, an orchestrator reconciliation pass inspects active jobs in `storage.local`. In-flight jobs interrupted by unload are picked up and resumed safely.
   - All network operations are designed to be idempotent (using SHA-256 deduplication and blob hash checking) so resume operations never produce duplicate commits.

## Consequences

- **Pros:**
  - Zero memory leaks: background page can unload cleanly without breaking long-running operations.
  - Resilience against browser restarts, tab crashes, or system sleep.
  - Future-proof: directly compatible with Manifest V3 background service workers / event pages.
- **Cons:**
  - `browser.alarms` granularity in release Firefox enforces a minimum period for recurring alarms (though `when` timestamps for one-off alarms fire promptly).
