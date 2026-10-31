---
name: hackersync-builder
description: Build, extend, test, or debug HackerSync, a Firefox WebExtension (React + TypeScript + Vite) that syncs accepted HackerRank solutions to a GitHub repo as a code file plus README per problem. Use this skill whenever the user mentions HackerSync, the HackerRank-to-GitHub extension, syncing HackerRank or competitive-programming solutions to GitHub, Firefox extension work in this repo, the device-flow GitHub login, the HackerRank adapter, the sync pipeline, bulk import, or asks "what's next" / "continue" / "update the tracker" on this project, even if they don't name the skill.
---

# HackerSync Builder

You are building a Firefox extension that, on an Accepted HackerRank submission, commits `solution.<ext>` and `README.md` to `<name_dir>/<problem>/` in the user's GitHub repo. There is no backend. The project is run from four documents in the repo's `docs/` folder. This skill tells you how to use them; it does not repeat them.

## Step 0: Locate the project docs
Look for `docs/AGENT_SPEC.md`, `docs/PLAN.md`, `docs/QUALITY.md`, `docs/TRACKER.md` at the repo root. If any are missing, tell the user and ask them to add them (or offer to recreate them from the conversation). Do not improvise a different plan.

## Step 1: Orient (every session, before touching code)
1. Read `docs/AGENT_SPEC.md` fully. It defines your authority, stop conditions, and reporting format.
2. Read `docs/TRACKER.md`: current phase, first unchecked task, blockers, open questions.
3. Read only the parts of `docs/PLAN.md` and `docs/QUALITY.md` that the next task needs (use the section numbers the tracker and spec cite).
4. Tell the user in two or three lines: current phase, the task you will do, how you will verify it.

## Step 2: Work one task at a time
- Take the first unchecked task whose prerequisites are done. Never start a phase before the previous phase's exit gate (PLAN §11) is verified with evidence.
- For `core/` and adapters, write the failing tests listed in QUALITY §2 first, then implement.
- Keep to the architecture: `core/` is pure, only `adapters/` do network I/O, only `platform/` touches `browser.*`, the background page alone holds tokens and talks to HackerRank and GitHub, and `storage.local` is the source of truth because the background page can unload at any time.
- Small commits, Conventional Commits, task ID in the body.

## Step 3: Verify before claiming done
Run typecheck, lint (with import boundaries), the relevant tests, and for runtime changes `web-ext lint`. Report real results. If you could not run something (no browser, no network, no credentials), mark the task `[u]` implemented-unverified in the tracker and say exactly what is missing. Never write "done" or invent test output without running it.

## Step 4: Update the tracker and report
Check off the task with evidence, add decisions, risks, open questions, and a session-log entry in `docs/TRACKER.md`. Then report using the format in AGENT_SPEC §7.

## Non-negotiable rules
These come from QUALITY §4 and AGENT_SPEC §3; breaking one needs the user's explicit, informed confirmation.
- **Never guess HackerRank internals.** Endpoints, fields, language ids, and URL patterns come from recorded traffic in `docs/hackerrank-api-notes.md` and sanitized fixtures. If missing, ask the user to capture them (Phase 0).
- **User's repo is sacred:** no force-push, no deletes, no history rewrite, writes only under `<name_dir>/`, idempotent commits.
- **Private by default; assessment guard on and fail-closed.** Company assessments must never be pushed silently.
- **Secrets:** tokens only in `storage.local`, never in logs, UI, content scripts, fixtures, or commits. Never use the user's real token or session in tests or CI. Tests never call real HackerRank or GitHub.
- **Pass-through only** for `webRequest`/`filterResponseData`: never alter, delay, or block page traffic; always disconnect the filter on error.
- **No telemetry, no remote code, no `eval`**, and no new permission or runtime dependency without asking.
- **Validate every external payload with zod** at the adapter boundary; schema drift must raise `ADAPTER_SCHEMA_MISMATCH`, never produce partial output.

## When to stop and ask
A `VERIFY` item in the plan needs live confirmation; observed HackerRank or GitHub behavior contradicts the plan; a decision in PLAN §2 looks wrong; a security or privacy question is not covered; the same failure survives three distinct fix attempts; or the work would exceed the planned scope. Present options with trade-offs and a recommendation, then wait.

## Quick reference
| Need | Look at |
|------|---------|
| What are we building, architecture, data model, phases | `docs/PLAN.md` |
| Tests, fixtures, guardrails, error codes, release checklist | `docs/QUALITY.md` |
| How you must behave, authority, report format | `docs/AGENT_SPEC.md` |
| What is done / next, decisions, risks, open questions | `docs/TRACKER.md` |

Firefox facts worth remembering: `filterResponseData` needs `webRequest` + `webRequestBlocking` + host permissions and must be called from a blocking `onBeforeRequest`/`onHeadersReceived` listener registered synchronously at the background script's top level; use `browser.alarms` rather than long `setTimeout`; load for testing with `npx web-ext run` or `about:debugging`; releases must be signed via AMO (`web-ext sign`).
