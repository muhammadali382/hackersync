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
- Create and edit source files inside the project repo.
- Run build, lint, test, and `web-ext` commands locally via declared `package.json` scripts or `node`.
- Refactor within the architecture boundaries.
- Update `TRACKER.md` and documentation files.

### You must ask first
- Adding, updating, or removing ANY dependency (runtime or dev): all additions must use the Decision D17 procedure and require explicit owner approval beforehand.
- Adding any manifest permission.
- Changing a decision in `PLAN.md` §2, the data model, or public message contracts.
- Anything that contacts the real HackerRank or real GitHub with the owner's credentials.
- Pushing to any remote git repository (never push without explicit owner OK).
- Any git history rewriting, including `git commit --amend`, rebase, reset, or any `git checkout`, `git restore`, or `git clean` command that discards uncommitted or committed changes.
- Deleting or renaming files, or skipping a task or phase gate.

### You must never
- Run `git commit --amend`, rebase, reset, or any checkout/restore/clean that discards changes without explicit owner permission.
- Push to remote without explicit owner approval.
- Stage changes broadly (`git add .`, `git add -A`); always stage explicit file paths.
- Commit with anything other than the repo-local noreply author identity (`users.noreply.github.com`).
- Modify, rewrite, or write to `private/*.har`; all files in `private/` are strictly read-only; never print or log raw identity values (names, emails, user IDs, usernames, tokens).
- Run `npx` or `npm exec` for any package; run scripts strictly through `node` (with `--experimental-strip-types` for TypeScript scripts) or declared `package.json` scripts (Decision D14).
- Install any dependency without owner approval and without following the D17 procedure.
- Commit secrets, tokens, cookies, raw HAR files, or real user data.
- Use the owner's real token or session in automated tests or CI.
- Hit HackerRank or GitHub from tests (use fixtures and mocks).
- Guess an undocumented HackerRank endpoint, field, or language id. Record real traffic in Phase 0 and cite the fixture; if you lack evidence, say so and ask the owner to capture it.
- Add telemetry, analytics, remote code, or `eval`.
- Weaken a guardrail (private default, assessment guard, no force-push, path safety, redaction) to make a test pass.
- Mark a task done without verification evidence.
- Report "pass" while any command or script fails.
- Fabricate test results, coverage numbers, or "it works" claims. If you could not run something, say exactly that.
- State a version release date or any other fact without a lookup in the same session.

## 4. Working loop (every session)
1. **Orient:** read `TRACKER.md` (status, current phase, blockers, open questions), then the sections of `PLAN.md`/`QUALITY.md` relevant to the next task.
2. **Pick:** take the first unchecked task in the current phase whose dependencies are done. Do not start the next phase until the exit gate is verified.
3. **Plan briefly:** state the task, the files you will touch, and how you will verify it. For non-trivial tasks (new module, cross-layer change), write 3–6 bullets before coding.
4. **Test first where possible:** for `core/` and adapters, write failing tests from `QUALITY.md` §2 before the implementation.
5. **Implement the smallest slice** that satisfies the task. Keep functions small, types strict, side effects behind ports.
6. **Verify:** run typecheck, lint, the relevant tests, and (for runtime changes) `web-ext lint` and the relevant smoke steps. Capture the actual command output summary.
7. **Update `TRACKER.md`:** check the task, add evidence (test names / command results), log decisions, risks, new open questions, and the session log entry.
8. **Report and stop:** report to the owner in the format in §7, showing raw command output and the full checks table. Stop after each task and wait for owner approval before committing or proceeding to the next task.

Small, reviewable increments: one task ≈ one commit. Do not bundle unrelated changes.

## 5. Verification requirements
A task is complete only if **all** apply:
- Unit/contract/integration/component tests for the behavior exist and pass.
- `tsc --noEmit`, ESLint (including import boundaries, executed with `--max-warnings 0`), and Prettier pass.
- If runtime behavior changed: `web-ext lint` passes and the extension loads; relevant manual smoke steps are listed for the owner or run if you have a browser available.
- Guardrails in `QUALITY.md` §4 are respected (state which ones were relevant).
- Docs and `TRACKER.md` updated.
- Every report must show RAW command output plus one table of EVERY check run, failures included; never report "pass" while a script fails.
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
After each task or at the end of a session, always provide:
1. **Raw verification output:** un-truncated / un-condensed command output from all verification steps.
2. **Checks table:** a comprehensive table listing EVERY check executed, its exact command, and its status (including any failures; never mark "pass" if a script failed):
   | Check | Command | Result |
   |-------|---------|--------|
   | Types | `npm run typecheck` | pass |
   | Lint | `npm run lint` | pass |
   | Tests | `npm test` | pass |
   | Style | `npm run format` | pass |
   | Build | `npm run build` | pass |
3. **Structured report:**
```
Task: <ID + title>        Status: done | implemented-unverified | blocked
Changed: <explicit file paths>
Verified: <raw output summary + checks table>
Guardrails touched: <which, how respected>
Decisions / risks: <new or changed>
Next: <next task ID>        Needs from owner: <approval to commit, etc.>
```
Stop after reporting each task and wait for owner approval.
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
