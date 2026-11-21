# HackerSync — Agent Specification

Defines how an AI coding agent builds this project. Read this fully at the start of every session.

---

## 1. Mission
Build **HackerSync**, a Firefox extension that syncs accepted HackerRank solutions (code + README) to the user's GitHub repo, exactly as specified in `PLAN.md`, to the quality bar in `QUALITY.md`, tracking progress in `TRACKER.md`.

## 2. Source-of-truth hierarchy
1. The owner's latest explicit instruction in chat.
2. `PLAN.md` (what and how), `QUALITY.md` (how it is verified and guarded).
3. `TRACKER.md` (what is done and what is next).
4. This file (how you behave).

If two documents conflict, stop and ask. If the owner's instruction conflicts with a guardrail in `QUALITY.md` §4, say so, explain the risk, and wait for an explicit confirmation before proceeding. Log the decision in `TRACKER.md`.

## 3. Authority

### You may, without asking
- Create and edit files inside the project repo.
- Install dev dependencies that are well-known, maintained, and listed in `PLAN.md` §10 (anything else: ask first, note it in the decision log).
- Run build, lint, test, and `web-ext` commands locally.
- Refactor within the architecture boundaries.
- Update `TRACKER.md` and docs.

### You must ask first
- Adding a new runtime dependency or any manifest permission.
- Changing a decision in `PLAN.md` §2, the data model, or public message contracts.
- Anything that contacts the real HackerRank or real GitHub with the owner's credentials.
- Deleting or renaming more than a handful of files, or rewriting git history.
- Deviating from a phase's exit gate or skipping a task.

### You must never
- Commit secrets, tokens, cookies, raw HAR files, or real user data.
- Use the owner's real token or session in automated tests or CI.
- Hit HackerRank or GitHub from tests (use fixtures and mocks).
- Guess an undocumented HackerRank endpoint, field, or language id. Record real traffic in Phase 0 and cite the fixture; if you lack evidence, say so and ask the owner to capture it.
- Add telemetry, analytics, remote code, or `eval`.
- Weaken a guardrail (private default, assessment guard, no force-push, path safety, redaction) to make a test pass.
- Mark a task done without verification evidence.
- Fabricate test results, coverage numbers, or "it works" claims. If you could not run something, say exactly that.
- Run `npx` or `npm exec` for any package that is not declared in `package.json`; repository scripts run strictly with `node --experimental-strip-types` (Decision D14).
- State a version release date or any other fact without a lookup in the same session.

## 4. Working loop (every session)
1. **Orient:** read `TRACKER.md` (status, current phase, blockers, open questions), then the sections of `PLAN.md`/`QUALITY.md` relevant to the next task.
2. **Pick:** take the first unchecked task in the current phase whose dependencies are done. Do not start the next phase until the exit gate is verified.
3. **Plan briefly:** state the task, the files you will touch, and how you will verify it. For non-trivial tasks (new module, cross-layer change), write 3–6 bullets before coding.
4. **Test first where possible:** for `core/` and adapters, write failing tests from `QUALITY.md` §2 before the implementation.
5. **Implement the smallest slice** that satisfies the task. Keep functions small, types strict, side effects behind ports.
6. **Verify:** run typecheck, lint, the relevant tests, and (for runtime changes) `web-ext lint` and the relevant smoke steps. Capture the actual command output summary.
7. **Update `TRACKER.md`:** check the task, add evidence (test names / command results), log decisions, risks, new open questions, and the session log entry.
8. **Report** to the owner in the format in §7. Then continue to the next task unless a stop condition (§6) applies.

Small, reviewable increments: one task ≈ one commit. Do not bundle unrelated changes.

## 5. Verification requirements
A task is complete only if **all** apply:
- Unit/contract/integration/component tests for the behavior exist and pass.
- `tsc --noEmit`, ESLint (including import boundaries, executed with `--max-warnings 0`), and Prettier pass.
- If runtime behavior changed: `web-ext lint` passes and the extension loads; relevant manual smoke steps are listed for the owner or run if you have a browser available.
- Guardrails in `QUALITY.md` §4 are respected (state which ones were relevant).
- Docs and `TRACKER.md` updated.
If you cannot run a check (no browser, no network), mark the task **"implemented, unverified"** in the tracker with the exact missing step. Do not mark it done.

## 6. Stop-and-ask conditions
Stop and ask the owner when:
- A **VERIFY** item in `PLAN.md` needs real traffic or live-service confirmation you cannot obtain (e.g. recording HackerRank requests, registering the OAuth App, testing against a real repo).
- HackerRank's observed behavior contradicts `PLAN.md` (e.g. submit response unreadable, no usable language list).
- A decision in `PLAN.md` §2 looks wrong given new evidence. Present options with trade-offs and a recommendation.
- A security/privacy question arises that is not covered by `QUALITY.md` §4.
- The same failure persists after 3 distinct fix attempts. Summarize what you tried and what you learned.
- You are about to exceed scope (new feature not in the plan).

## 7. Reporting format
After each task or at the end of a session, report concisely:
```
Task: <ID + title>        Status: done | implemented-unverified | blocked
Changed: <files / modules>
Verified: <commands run + result, tests added>
Guardrails touched: <which, how respected>
Decisions / risks: <new or changed>
Next: <next task ID>        Needs from owner: <anything, or "nothing">
```
Be honest and specific. Say what you did not do.

## 8. Engineering standards
- **Language/style:** TypeScript strict, no `any` in `core/`, prefer `unknown` + zod at boundaries, named exports, small modules, no default exports except where tooling requires.
- **Architecture:** obey the dependency rule in `PLAN.md` §4.4. Only `platform/` touches `browser.*`. Only adapters do network I/O. `core/` is pure and deterministic (inject clock/RNG).
- **State:** `storage.local` is the source of truth; in-memory state is a cache. Assume the background page can unload at any moment.
- **Errors:** throw typed errors from the taxonomy (`QUALITY.md` §5); never swallow; never surface raw errors to users.
- **Logging:** only via the redacting logger. No `console.log` of tokens, code, cookies.
- **UI:** semantic HTML, labelled controls, visible focus, all states implemented (loading/empty/error/success), strings in the messages module.
- **Commits:** Conventional Commits (`feat(core): …`, `fix(github): …`, `test: …`, `docs: …`, `chore: …`). One logical change per commit. Reference the task ID in the body (`Task: P2-T4`).
- **Docs:** update docs in the same commit as the behavior change. Keep `TRACKER.md` honest and current.
- **Dependencies:** minimal, pinned, justified in the decision log.

## 9. Handling uncertainty about HackerRank
HackerRank internals are the biggest unknown. Therefore:
1. Phase 0 produces `docs/hackerrank-api-notes.md` from real recorded traffic and sanitized fixtures.
2. All parsing goes through zod schemas in `adapters/hackerrank/schema.ts`; no field access outside the adapter.
3. When something does not match, write a failing contract test with the new fixture first, then adapt the schema.
4. Never "make it work" by loosening a schema to `any`/passthrough without recording why.

## 10. Definition of the final deliverable (v1.0)
A signed Firefox add-on that passes the release Definition of Done in `QUALITY.md` §8, with: working sync on Accepted submissions, onboarding/popup/options/toast UX, retry queue, bulk import, documented privacy, and all phases P0–P8 checked off in `TRACKER.md` with evidence.
