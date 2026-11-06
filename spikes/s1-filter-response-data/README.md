# Spike 1: HackerRank `filterResponseData` Pass-Through & Cookie-Only Fetch

- **Task:** P0-S1
- **Status:** ready for owner verification (awaiting owner test)
- **Relevant ADR:** [`docs/adr/0001-submission-detection-filter-response-data.md`](file:///home/aiml/Documents/hackersync/docs/adr/0001-submission-detection-filter-response-data.md)

---

## Purpose
1. **Pass-Through Stream Interception:** Verify whether Firefox's `browser.webRequest.filterResponseData` can intercept the `POST .../submissions` response stream on HackerRank without delaying, altering, or blocking the user's browser session.
2. **Cookie-Only Fetch Test:** Determine whether background `fetch` requests using session cookies (`credentials: "include"`) succeed on `GET` submission endpoints without sending an `x-csrf-token` header.

---

## Guardrails Enforced in Spike
- **Strict Pass-Through:** `filter.write(event.data)` is called immediately inside `filter.ondata`. Bytes are never held back or modified.
- **Fail-Safe Disconnect:** On any stream error or exception, `filter.disconnect()` is called immediately to prevent page hang.
- **No Scripted Traffic:** Does not generate automated HackerRank traffic; only passively observes user-initiated browser submissions.
- **Zero Secrets:** No passwords, tokens, or raw cookie values are printed or stored.

---

## How to Run in Firefox

### Option A: Via `about:debugging` (Recommended)
1. In Firefox, open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on...**.
3. Select `spikes/s1-filter-response-data/manifest.json`.
4. In another tab (logged into HackerRank), open any practice problem (e.g. `https://www.hackerrank.com/challenges/py-hello-world/problem`).
5. Click **Submit Code** on HackerRank.
6. Verify that the HackerRank page submits and updates normally.
7. Click the extension icon in the Firefox toolbar to open the popup.

### Option B: Via `web-ext run`
```bash
npx web-ext run --source-dir spikes/s1-filter-response-data
```

---

## What Output to Report Back
Copy or note the following fields from the extension popup:
1. **Captured Stream:**
   - Did `submissionId` appear? (e.g., `486422xxx`)
   - Did `status` appear as `"Processing"`?
   - Did the HackerRank webpage behave 100% normally with no delay or errors?
2. **Cookie-Only Fetch Check:**
   - Single submission endpoint status: (Did it return `status: 200` with `hasModel: true`?)
   - Global history endpoint status: (Did it return `status: 200`?)
   - Verdict observed: (e.g., `Wrong Answer` or `Accepted`)
