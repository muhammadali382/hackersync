# ADR-0005: Build-Time Elimination of Zod Function Constructors

- **Status:** Accepted
- **Date:** 2026-11-22
- **Task:** P1-T6 / Follow-up (Risk R8)

## Context

Firefox WebExtension security policies and Mozilla Add-on (AMO) review guidelines strictly forbid the execution of `eval()`, `new Function()`, or dynamic code evaluation in shipped extension bundles.

In Phase 1, `zod@4.6.7` was introduced to validate inter-process message contracts (`src/shared/messages.ts`) and domain state models (`src/shared/domain.ts`). While runtime evaluation is forced to run strictly in interpreted mode via `z.config({ jitless: true })` (centralized in `src/shared/zod-config.ts`), two dead-code paths in the compiled bundle `dist/background.js` still referenced the `Function` constructor:
1. `allowsEval` capability probe in `node_modules/zod/v4/core/util.js` (probing `new Function("")` inside a `try/catch`).
2. `Doc.prototype.compile` in `node_modules/zod/v4/core/doc.js` (invoking `new Function(...)` to construct JIT-compiled validator functions).

Even though these paths are unreachable at runtime under `jitless: true`, static analysis tools such as `web-ext lint` detect the constructor AST pattern and report warning code `DANGEROUS_EVAL`. This poses an AMO review risk (Risk R8) and creates friction during automated and manual add-on reviews.

## Decision

We implement **Option (a): Build-Time Replacement Plugin** via a dedicated Vite/Rollup plugin in `build/plugins/zod-eval-patch.ts`.

### 1. Targeted Source Transformations
The plugin hooks into Rollup's `transform` phase and applies exact string rewrites exclusively to the pinned dependency files from `zod@4.6.7`:
* In `node_modules/zod/v4/core/util.js`: Replaces the `allowsEval` `try/catch` probe with an immediate `return false;`.
* In `node_modules/zod/v4/core/doc.js`: Replaces `Doc.prototype.compile` with a throwing stub (`throw new Error("Doc.prototype.compile disabled in WebExtension build");`).

### 2. Strict Exact-Count Assertions
To prevent silent failures if upstream dependencies change:
* Each replacement pattern is asserted to match **exactly 1 time** within its respective target file.
* If a pattern matches 0 times or more than 1 time, the build immediately fails with an error naming `zod@4.6.7` and referencing ADR-0005.
* The plugin options support `enforce: true` (used during the `background.js` build) to assert at `buildEnd` that both transformations occurred.

### 3. Upstream Maintenance Invariant
Any future bump of the `zod` dependency must re-verify the AST and source text of `allowsEval` and `Doc.compile`. If the Zod internal implementation changes, the build will break loudly rather than silently letting a Function constructor into `dist/`.

## Verification & AMO Reviewer Reproducibility

An AMO reviewer or developer can independently reproduce the clean build with zero `DANGEROUS_EVAL` warnings using the following standard steps:

```bash
# 1. Install pinned dependencies cleanly with scripts disabled
npm ci --ignore-scripts

# 2. Build the WebExtension distribution
npm run build

# 3. Validate with Mozilla's official linter
npm run ext:lint
```

Expected validation outcome:
* **Errors:** 0
* **Warnings:** 1 (`MISSING_DATA_COLLECTION_PERMISSIONS`, tracked in Risk R7 for decision in Phase 8).
* **`DANGEROUS_EVAL`:** Completely eliminated (0 occurrences).
* **Automated test:** `tests/unit/build.test.ts` scans all `.js` files in `dist/` and asserts zero `new Function` / `Function(...)` constructor calls.

## Measured Bundle Impact

* **`dist/background.js` raw size:**
  * Before patch: 103,341 bytes (measured)
  * After patch: 103,214 bytes (measured)
  * Delta: -127 bytes (-0.12%)
* **`dist/background.js` gzip size:**
  * Before patch: 29,786 bytes (measured)
  * After patch: 29,751 bytes (measured)
  * Delta: -35 bytes (-0.12%)
