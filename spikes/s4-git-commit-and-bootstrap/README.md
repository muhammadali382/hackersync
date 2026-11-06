# Spike 4: Git Data REST API Commit, Empty Repo Bootstrap & GraphQL Comparison

- **Task:** P0-S4
- **Status:** **WRITTEN, AWAITING EXECUTION**
- **Relevant ADR:** [`docs/adr/0004-git-commit-strategy-and-bootstrap.md`](file:///home/aiml/Documents/hackersync/docs/adr/0004-git-commit-strategy-and-bootstrap.md)

---

## Purpose
1. **Empty Repository Bootstrap**: Verify whether a freshly created, completely empty repository (0 commits, no branch ref) cleanly bootstraps via the GitHub Contents API (`PUT /repos/{owner}/{repo}/contents/README.md`) before subsequent problem commits.
2. **Atomic Multi-File Commit**: Verify atomic commit of 2 files (`solution.py` and `README.md`) under a structured path using the GitHub Git Data REST API without git CLI or local clone.
3. **GraphQL Comparison**: Compare against GitHub GraphQL API (`createCommitOnBranch` mutation), observing requirements on existing branch HEAD vs REST Git Data API.
4. **Safety Verification**: Verify that `force: false` is strictly respected on `PATCH /git/refs/heads/{branch}`, preventing history rewrites.

---

## Guardrails Enforced
- **Sandbox Requirement**: Safeguard in `background.js` strictly requires repository names to contain `"sandbox"` (e.g. `hackersync-sandbox-test`) and rejects real/production repository names.
- **Tokens in `storage.local` Only**: Token is saved to `storage.local` by background script, never read by popup (popup reads only `s4_has_token` boolean flag), and never logged, printed, or sent anywhere except `api.github.com`.
- **Zero Force Push**: `force: false` is hardcoded on all reference updates.

---

## 3-Step Execution Order on ONE Empty Private Sandbox Repo

All three operations run sequentially on a single empty private test repository:

1. **Step 1: Bootstrap Empty Repo (`PUT /contents/README.md`)**
   - Target: Brand-new GitHub repo with 0 commits and no branch.
   - Action: Contents API initializes the root `README.md` and creates the `main` branch (Commit #1).
2. **Step 2: REST Git Data API (2-File Commit: Solve Me First)**
   - Target: Same repo, now with `main` at Commit #1.
   - Action: Git Data REST API reads HEAD commit, creates blobs for `solution.py` and problem `README.md`, creates a tree, creates Commit #2, and updates `refs/heads/main` (`force: false`).
3. **Step 3: GraphQL createCommitOnBranch (2-File Commit: Simple Array Sum)**
   - Target: Same repo, now with `main` at Commit #2.
   - Action: Fetches HEAD commit OID (`expectedHeadOid`), executes single GraphQL mutation creating Commit #3 on `main` with two files for `simple-array-sum`.

---

## What Output to Report Back

When each step finishes in the popup, the result JSON is rendered in the output box. Report the resulting `commitSha` and verification on GitHub:
- [ ] Step 1 output: `commitSha` for root `README.md`
- [ ] Step 2 output: `commitSha` and `treeSha` for `solve-me-first`
- [ ] Step 3 output: `commitSha` for `simple-array-sum` via GraphQL
