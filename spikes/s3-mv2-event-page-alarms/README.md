# Spike 3: MV2 Event Page (`persistent: false`) & Alarms Job Resumption

- **Task:** P0-S3
- **Status:** ready for owner verification (awaiting owner test)
- **Relevant ADR:** [`docs/adr/0003-mv2-event-page-vs-mv3-serviceworker.md`](file:///home/aiml/Documents/hackersync/docs/adr/0003-mv2-event-page-vs-mv3-serviceworker.md)

---

## Purpose
Empirically verify:
1. Firefox MV2 non-persistent background event page (`"persistent": false`) suspends and discards all in-memory JS variables when unloaded or terminated.
2. A top-level synchronous `browser.alarms.onAlarm` listener successfully wakes up the terminated event page when scheduled alarms fire.
3. Asynchronous sync jobs that were interrupted or scheduled across an event page boundary reliably resume their state and execution from `browser.storage.local`.

---

## How to Run in Firefox

### Step 1: Load the Temporary Add-on
1. Open Firefox and go to:
   ```
   about:debugging#/runtime/this-firefox
   ```
2. Click **"Load Temporary Add-on..."**
3. Select:
   ```
   /home/aiml/Documents/hackersync/spikes/s3-mv2-event-page-alarms/manifest.json
   ```

### Step 2: Start the Fake Job
1. Click the **HackerSync S3** icon in the Firefox toolbar to open the popup.
2. Note the initial **Event Page Boot Count** (e.g. `1 boot`) and the current **In-Memory Session ID** (e.g. `a3f9c1`).
3. Click **"Start Fake Job (15s Alarm)"**.
   - The job state will enter `WAITING_FOR_ALARM (~15s)`.

### Step 3: Terminate the Event Page
1. Immediately switch back to the `about:debugging#/runtime/this-firefox` tab.
2. Under **HackerSync Spike 3 - Event Page & Alarms Resume**, find the background script section and click **"Terminate background script"** (or wait for the Firefox idle timer to unload it).
   - This destroys the active JavaScript VM and wipes in-memory variables.

### Step 4: Observe Alarm Wake-Up & Resumption
1. Wait 15–20 seconds for the alarm timer to trigger.
   - **Important Rule**: If the 15-second alarm does not fire immediately at 15s, wait up to 2 minutes (Firefox can batch/clamp event page alarm triggers) and report the observed delay.
2. Click the **HackerSync S3** toolbar icon to reopen the popup.
3. Observe the displayed job status, boot count, and diagnostic event stream.

---

## What Output to Report Back

Report the fields displayed in the popup or copy the log output:

```json
{
  "bootCount": 2,
  "coldBootResumed": true,
  "createdInSession": "<session-id-1>",
  "resumedInSession": "<session-id-2>",
  "jobStatus": "RESUMED_FROM_STORAGE",
  "step": 2,
  "elapsedSeconds": 15.2
}
```

Checklist to confirm:
- [ ] Did clicking **"Terminate background script"** unload the background page?
- [ ] Did the alarm automatically re-spawn the background script (boot count incremented)?
- [ ] Did the job resume from `storage.local` without errors?
- [ ] Did `createdInSession` != `resumedInSession`?
