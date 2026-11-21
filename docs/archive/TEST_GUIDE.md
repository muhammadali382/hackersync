> Historical: P0 spike test guide, spikes concluded.

# HackerSync Spikes: 1-Page Test Guide (S3, S1, S2)

> **Hard Rules**: No client secrets. Tokens are saved strictly in `storage.local` and never printed or logged. No scripted HackerRank traffic (user session only). Spikes never alter page traffic.

---

### Test 1: Spike 3 — Event Page & Alarms Resume (`spikes/s3-mv2-event-page-alarms`)

**Goal**: Prove a non-persistent MV2 event page unloads/terminates, but wakes up on a scheduled alarm and recovers job state from `storage.local`.

1. In Firefox, navigate to: `about:debugging#/runtime/this-firefox`
2. Click **"Load Temporary Add-on..."** $\rightarrow$ select `spikes/s3-mv2-event-page-alarms/manifest.json`.
3. Click the **HackerSync S3** toolbar icon to open the popup.
4. Note the initial **Boot Count** (e.g. `1 boot`) and **In-Memory Session ID** (e.g. `f4a8b2`).
5. Click **"Start Fake Job (15s Alarm)"**.
6. **Immediately close the popup** (click anywhere in the web page or switch tabs).
7. In the `about:debugging` tab, find **HackerSync Spike 3** and click **"Terminate background script"** (or wait for Firefox to suspend it).
8. Wait 15–20 seconds for the alarm to trigger.
   *(Rule: If the alarm does not fire immediately at 15s, wait up to 2 minutes as Firefox can clamp/batch background event page alarms).*
9. Click the **HackerSync S3** toolbar icon to reopen the popup.

**What to Report Back for S3:**
```json
{
  "bootCount": 2,
  "coldBootResumed": true,
  "createdInSession": "<session-id-1>",
  "resumedInSession": "<session-id-2>",
  "jobStatus": "RESUMED_FROM_STORAGE",
  "observedElapsedSeconds": <number, e.g. 15.3>
}
```

---

### Test 2: Spike 1 — `filterResponseData` & CSRF Check (`spikes/s1-filter-response-data`)

**Goal**: Prove `filterResponseData` pass-through intercepts the submit response without delaying/altering the page, and test whether background `fetch` with session cookies works without `x-csrf-token`.

1. In `about:debugging#/runtime/this-firefox`, click **"Load Temporary Add-on..."** $\rightarrow$ select `spikes/s1-filter-response-data/manifest.json`.
2. In another tab logged into HackerRank, open any practice problem (e.g., `https://www.hackerrank.com/challenges/solve-me-first/problem` or `py-hello-world`).
3. Click **"Submit Code"** on HackerRank. Confirm the page submits normally with zero delay or interference.
4. Click the **HackerSync S1** toolbar icon to open the popup.

**What to Report Back for S1:**
```json
{
  "submissionCaptured": {
    "submissionId": "<integer id>",
    "status": "Processing"
  },
  "cookieOnlyOutcome": "<cookie-only worked | CSRF needed | no token captured (inconclusive)>",
  "singleSubmissionStatus": <e.g. 200>,
  "globalHistoryStatus": <e.g. 200>,
  "pageInterferenceObserved": false
}
```

---

### Test 3: Spike 2 — GitHub Device Flow (`spikes/s2-github-device-flow`)

**Goal**: Prove GitHub OAuth App Device Flow works from the background page using Client ID `Ov23liq07czKZzdMe8yA` (no client secret), confirm non-expiring token behavior, verify via `GET /user`, and test the "Forget Token" button.

1. In `about:debugging#/runtime/this-firefox`, click **"Load Temporary Add-on..."** $\rightarrow$ select `spikes/s2-github-device-flow/manifest.json`.
2. Click the **HackerSync S2** toolbar icon to open the popup.
3. Select scope `read:user` and click **"Start Device Authorization"**.
4. Click **"Copy Code"**, then click **"Open GitHub Activation Page"** (or visit `https://github.com/login/device`).
5. Paste the code into GitHub and approve authorization.
6. Return to the popup. It polls every 5s and automatically resolves when authorized.
7. Verify that the popup shows verification details without displaying any token characters.
8. Click **"Forget Token"** and confirm it deletes the token from `storage.local` and returns to unauthenticated state.

**What to Report Back for S2:**
*(Reminder: Never paste your raw token string)*
```json
{
  "tokenStoredInStorageLocal": true,
  "tokenLength": 40,
  "scopeGranted": "read:user",
  "hasExpiresIn": false,
  "expiresInValue": null,
  "hasRefreshToken": false,
  "userApiResult": {
    "httpStatus": 200,
    "login": "<your-github-username>",
    "oauthScopes": "read:user",
    "rateLimitRemaining": "<number>"
  },
  "forgetTokenWorked": true
}
```
