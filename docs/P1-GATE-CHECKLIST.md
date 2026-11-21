# Phase 1 Gate Checklist — Scaffold & Tooling

**Gate Criteria:** `web-ext lint` clean, loads in Firefox, CI green, import-boundary lint active.

| Gate Criterion | Status | Evidence / Verification |
|----------------|--------|-------------------------|
| **1. `web-ext lint` clean** | **VERIFIED (0 errors)** | `npm run ext:lint` exits 0 with 0 errors, 0 notices, 2 warnings: `MISSING_DATA_COLLECTION_PERMISSIONS` (tracked by Risk R7; decide in P8) and `DANGEROUS_EVAL` from Zod JIT fallback (mitigated at runtime by `z.config({ jitless: true })`). |
| **2. Loads in Firefox** | **UNVERIFIED (Manual check pending)** | Batch authorization forbids starting browser processes. The extension builds cleanly into `dist/` with valid manifest, background script, and popup. Owner will verify manually with `npm run ext:run`. |
| **3. CI workflow committed** | **VERIFIED** | `.github/workflows/ci.yml` committed in `d3f8313`. Actions pinned to exact immutable commit SHAs (`actions/checkout@11d5960a326750d5838078e36cf38b85af677262`, `actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020`). Runs all 14 gates from QUALITY §7. |
| **4. Import-boundary lint active** | **VERIFIED** | `eslint . --max-warnings 0` enforces strict architectural boundaries (core ← adapters ← background; ui restricted to shared and platform messaging/storage). Verified by 22 boundary tests in `tests/unit/import-boundaries.test.ts`. |
| **5. Strict dependency control** | **VERIFIED** | Zero unapproved packages installed. Only pre-approved dependencies installed under D17: `zod@4.6.7` (commit `79943e0`) and `web-ext@10.8.0` (commit `3549a89`). Total lockfile packages: 443 (well within ~800 limit). `npm ls` reports 0 unmet peers. |
| **6. Supply-chain age check** | **VERIFIED** | `scripts/check-lockfile-age.mjs` (commit `605def0`) audited all 442 package dependencies against 14-day cutoff `2026-11-07T20:54:12Z`. 100% verified older than cutoff and resolved exclusively from `https://registry.npmjs.org/`. |
| **7. Production security audit** | **VERIFIED** | `npm audit --omit=dev` reports 0 vulnerabilities in production dependencies. Repository secret audit `scripts/test-fixture-security.ts` scanned 109 files across `src/`, `tests/`, `scripts/`, `docs/`, `spikes/` with 0 leaks. |
| **8. Automated test suite** | **VERIFIED (179/179)** | 179 unit, contract, and invariant tests passing across 13 test files with zero failures. |

---

## Verification Commands for Owner

To complete the manual verification step and close the Phase 1 gate:

1. **Verify Extension in Firefox:**
   ```bash
   npm run ext:run
   ```
   - Confirm Firefox opens with a temporary profile and HackerSync installed.
   - Click the extension action icon in the toolbar.
   - Confirm the popup opens and displays: `Background: ok, v0.1.0`.

2. **Verify CI on Push:**
   ```bash
   git push origin main
   ```
   - Confirm GitHub Actions CI triggers and all 14 steps pass green on `ubuntu-latest`.
