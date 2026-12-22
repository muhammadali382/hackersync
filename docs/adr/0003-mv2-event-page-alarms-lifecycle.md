# ADR-003: MV2 Event Page Lifecycle & Alarms Scheduling

- **Status:** verified
- **Date:** 2026-10-31
- **Verified Date:** 2026-11-03 (Firefox 158.0.1, spike-test profile)
- **Task:** P0-S3

## Context
HackerSync runs as a Manifest V2 extension with a non-persistent background script (`"persistent": false`, i.e., an Event Page) as mandated by PLAN §2 (D1). Firefox unloads event pages after inactivity to conserve system memory and CPU.

HackerRank submission evaluation (queueing, compilation, running test cases) frequently takes between 10 to 60 seconds before reaching a final verdict (`Accepted`, `Wrong Answer`, etc.). Furthermore, GitHub sync retries with exponential backoff may require delays ranging from 15 seconds to several hours.

If standard JavaScript timers (`setTimeout`, `setInterval`) are used, the background page can be suspended or unloaded by Firefox mid-wait, causing sync jobs to hang indefinitely.

## Decision

1. **Registering Listeners at Top Level is Required:**
   All event and alarm listeners (`browser.webRequest.onBeforeRequest`, `browser.alarms.onAlarm`, `browser.runtime.onMessage`, `browser.storage.onChanged`) must be registered synchronously in the root execution scope of `src/background/index.ts`. Listeners must never be registered dynamically inside async functions or promises, ensuring Firefox wakes the background script and routes events correctly.

2. **Never Keep Job State in Memory:**
   Background event page contexts are ephemeral and can be terminated at any moment. All domain state, in-flight jobs, retry counters, and pipeline progress must reside in `browser.storage.local`. In-memory variables are wiped on script termination and must only be used for scratch/ephemeral evaluation during active execution.

3. **Persist Before Each Side Effect:**
   Every job transition (`DETECTED` → `AWAITING_VERDICT` → `ACCEPTED` → `FETCHING` → `BUILDING` → `PUSHING` → `DONE`) must be committed to `browser.storage.local` before initiating the network request or side effect. If the process is killed mid-flight, the reconciler can safely inspect storage and resume idempotently.

4. **Resume Directly from Alarm Handlers:**
   Scheduled alarms wake up the event page and must resume the job directly from `browser.storage.local`. Resumption logic must never depend on user interaction or the popup being open.

5. **Alarm-Driven Polling & Retries:**
   - Use `browser.alarms` as the sole scheduling mechanism for delays and retry queues.
   - For short verdict polling cycles (< 1 minute), if the background page unloads, an alarm (`hs-poll-<jobId>`) wakes the script to query the status.
   - For retry backoff, alarms (`hs-retry-<jobId>`) are scheduled with `when: Date.now() + backoffMs`.

## Verification & Empirical Evidence (Spike 3)

- **Environment:** Firefox 158.0.1 (spike-test profile, Linux).
- **Archived prototype:** [`spikes/s3-mv2-event-page-alarms/`](https://github.com/muhammadali382/hackersync/tree/f940a4ac43aea41d25e2b07697eb74910a4b2d37/spikes/s3-mv2-event-page-alarms)
- **Observed Results:**
  1. Boot count increased by 1 between before and after the test; final value was 12 after repeated testing.
  2. Scheduled alarm (`s3_job_alarm`) fired and revived the background script via the top-level synchronous `browser.alarms.onAlarm` listener.
  3. Job state was successfully loaded and resumed from `browser.storage.local`.
  4. Verified that `createdInSession` and `resumedInSession` IDs differed, proving cold-boot execution in a fresh JS runtime.
  5. Popup state and termination method:
     - popup closed before alarm: not confirmed
     - background script terminated manually, or stopped by itself: not confirmed
     - Inspect clicked: not confirmed
  6. **Operational Observation:** Firefox took longer than 15 s to unload an idle background page on its own, so tests should terminate it manually.

## Consequences

- **Pros:**
  - Zero memory leaks: background page unloads cleanly without breaking long-running operations.
  - Resilience against browser restarts, tab crashes, or system sleep.
  - Future-proof: directly compatible with Manifest V3 background service workers / event pages.
- **Cons:**
  - `browser.alarms` granularity in release Firefox enforces a minimum period for recurring alarms (though `when` timestamps for one-off alarms fire promptly).
