# Phase 1 Gate Checklist — Scaffold & Tooling

**Gate Criteria:** `web-ext lint` clean, loads in Firefox, CI green, import-boundary lint active.

| Gate Criterion | Status | Evidence / Verification |
|----------------|--------|-------------------------|
| **1. `web-ext lint` clean** | **VERIFIED (0 errors)** | `npm run ext:lint` exits 0 with 0 errors, 0 notices, 1 warning: `MISSING_DATA_COLLECTION_PERMISSIONS` (tracked by Risk R7; decide in P8). Zero `DANGEROUS_EVAL` warnings (eliminated via build-time Vite plugin per ADR-0005). Verified by `scripts/check-ext-warnings.mjs`. |
| **2. Loads in Firefox** | **UNVERIFIED (Manual check pending)** | Batch authorization forbids starting browser processes. The extension builds cleanly into `dist/` with valid manifest, background script, and popup. Owner will verify manually following the step-by-step runbook below. |
| **3. CI workflow committed** | **VERIFIED** | `.github/workflows/ci.yml` committed in `d3f8313` and updated in `0a40d90`. Actions pinned to exact immutable commit SHAs (`actions/checkout@11d5960a326750d5838078e36cf38b85af677262`, `actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020`). Runs all 14 gates from QUALITY §7 plus warning code allowlist check. |
| **4. Import-boundary lint active** | **VERIFIED** | `eslint . --max-warnings 0` enforces strict architectural boundaries (core ← adapters ← background; ui restricted to shared and platform messaging/storage). Verified by 22 boundary tests in `tests/unit/import-boundaries.test.ts`. |
| **5. Strict dependency control** | **VERIFIED** | Zero unapproved packages installed. Only pre-approved dependencies installed under D17: `zod@4.6.7` (commit `79943e0`) and `web-ext@10.8.0` (commit `3549a89`). Total lockfile packages: 443 (well within ~800 limit). `npm ls` reports 0 unmet peers. |
| **6. Supply-chain age check** | **VERIFIED** | `scripts/check-lockfile-age.mjs` (commit `605def0`) audited all 442 package dependencies against 14-day cutoff `2026-11-07T20:54:12Z`. 100% verified older than cutoff and resolved exclusively from `https://registry.npmjs.org/`. |
| **7. Production security audit** | **VERIFIED** | `npm audit --omit=dev` reports 0 vulnerabilities in production dependencies. Repository secret audit `scripts/test-fixture-security.ts` scanned 109 files across `src/`, `tests/`, `scripts/`, `docs/`, `spikes/` with 0 leaks. Full audit notes 9 moderate dev dependencies from minimatch (Risk R5). |
| **8. Automated test suite** | **VERIFIED (190 passed \| 1 skipped / 191 total)** | 190 unit, contract, and invariant tests passing across 16 test files with zero failures and 1 test skipped in clean archive (HAR-dependent identity allowlist audit requires `private/`; 191/191 pass when `private/` is present). |

---

## Step-by-Step Manual Verification Runbook for Owner

Follow these exact steps to complete the manual gate verification in Firefox:

### 1. Build and Run in Firefox Profile `hackersync-dev`

> **Note on `npm run ext:run`:** The `ext:run` script in `package.json` is defined as `web-ext run --source-dir dist` and creates a fresh temporary profile by default. To run with your dedicated development profile `hackersync-dev`, pass the `--firefox-profile` argument explicitly as shown below.

1. Ensure the extension is freshly built:
   ```bash
   npm run build
   ```
2. Launch Firefox with the `hackersync-dev` profile:
   ```bash
   npm run ext:run -- --firefox-profile hackersync-dev
   ```
   *(Alternatively, if launching Firefox directly: `firefox -P hackersync-dev`, then navigate to `about:debugging#/runtime/this-firefox` and click "Load Temporary Add-on..." selecting `dist/manifest.json`).*

### 2. Verify in `about:debugging`

Navigate to `about:debugging#/runtime/this-firefox` in the running Firefox instance:
- **Name:** Confirm the add-on name displays as `HackerSync`.
- **Extension ID:** Confirm the extension ID displays as `hackersync@muhammadali.dev` (matching `src/manifest.ts` and Decision D12).
- **Version:** Confirm version displays as `0.1.0`.
- **Background Script:** Confirm background script `background.js` is loaded without error badges or crash notices.

### 3. Verify Popup UI & Message Roundtrip

1. In the Firefox browser toolbar, click the HackerSync action icon.
2. Confirm the popup window renders cleanly.
3. Confirm the popup displays the exact text:
   ```text
   Background: ok, v0.1.0
   ```
   *(This verifies that the popup rendered via `src/ui/popup/index.ts`, sent a type-safe `PING` message over `messagingPort`, and received a successful `PONG` response containing `{ version: '0.1.0' }` from `src/background/router.ts`).*

### 4. Verify Browser Console (Ctrl+Shift+J)

1. Open the Firefox Browser Console by pressing **`Ctrl+Shift+J`** (or Tools → Browser Tools → Browser Console).
2. Filter logs for messages originating from `moz-extension://`.
3. Confirm:
   - **Zero errors:** No JavaScript errors or unhandled promise rejections.
   - **Zero CSP violations:** No warnings regarding `script-src`, `eval`, or `Function()` constructor execution.

### 5. Verify Page Console on HackerRank

1. Navigate to `https://www.hackerrank.com/` (or any problem page such as `https://www.hackerrank.com/challenges/py-hello-world/problem`).
2. Open the Web Developer Tools by pressing **`F12`** (or `Ctrl+Shift+I`) and switch to the **Console** tab.
3. Confirm:
   - **Zero extension output:** No logs, banners, or console errors from HackerSync appear in the page's execution context.

### 6. Verify Manifest Permissions

Inspect permissions directly from `dist/manifest.json` using the following Node one-liner:
```bash
node -e "console.log(JSON.stringify(JSON.parse(require('node:fs').readFileSync('dist/manifest.json')).permissions))"
```
Expected output:
```json
["storage","alarms","webRequest","webRequestBlocking","https://www.hackerrank.com/*","https://api.github.com/*","https://github.com/*"]
```

Confirm that the permissions match `src/manifest.ts` exactly:
- `permissions`:
  - `"storage"`
  - `"alarms"`
  - `"webRequest"`
  - `"webRequestBlocking"`
  - `"https://www.hackerrank.com/*"`
  - `"https://api.github.com/*"`
  - `"https://github.com/*"`
- `content_scripts[0].matches`:
  - `["https://www.hackerrank.com/*"]` (strictly HTTPS per Decision D18)

### 7. Verify GitHub Actions Commit SHAs

Verify that the pinned commit SHAs in `.github/workflows/ci.yml` match official release tags from GitHub:
```bash
git ls-remote --tags https://github.com/actions/checkout.git | grep 11d5960a326750d5838078e36cf38b85af677262
git ls-remote --tags https://github.com/actions/setup-node.git | grep 49933ea5288caeca8642d1e84afbd3f7d6820020
```
Expected output:
- `11d5960a326750d5838078e36cf38b85af677262 refs/tags/v4.4.0` (also references `v4.4` and `v4`)
- `49933ea5288caeca8642d1e84afbd3f7d6820020 refs/tags/v4.4.0` (also references `v4.4` and `v4`)

### 8. Verify CI on Push

Push the repository commits to trigger remote CI:
```bash
git push origin main
```
Confirm GitHub Actions CI runs and all 14 verification steps pass green on `ubuntu-latest`.
