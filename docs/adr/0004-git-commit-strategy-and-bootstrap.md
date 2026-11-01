# ADR-004: GitHub Committer Strategy & Empty Repo Bootstrap

- **Status:** proposed, unverified
- **Date:** 2026-10-31
- **Task:** P0-S4

## Context
When an Accepted solution is confirmed, HackerSync must commit two or more files (`solution.<ext>` and `README.md`) under `<name_dir>/<problem-slug>/` in a single atomic git commit without ever force-pushing, rewriting history, or deleting unrelated files.

We evaluated two technical approaches:
1. **GitHub Git Data REST API** (`git/refs`, `git/trees`, `git/commits`)
2. **GitHub GraphQL API** (`createCommitOnBranch` mutation)

We also investigated how each approach handles an empty repository (a freshly created GitHub repository with no initial commits or branch refs).

## Decision

1. **Standard `Committer` Port Interface:**
   All committing logic is isolated behind a domain interface in `src/adapters/github/committer.ts`:
   ```ts
   export interface Committer {
     commit(params: CommitParams): Promise<CommitResult>;
     bootstrapEmptyRepo(repo: RepoRef): Promise<void>;
   }
   ```

2. **Primary Engine: `GitDataCommitter` (REST API):**
   - **Step 1:** Read reference `GET /repos/{owner}/{repo}/git/ref/heads/{branch}` to obtain the current HEAD commit SHA.
   - **Step 2:** Read commit `GET /repos/{owner}/{repo}/git/commits/{headSha}` to obtain `base_tree` SHA.
   - **Step 3:** Post new tree `POST /repos/{owner}/{repo}/git/trees` with `base_tree` and an array of objects:
     - `path`: sanitized relative path (strictly verified to start with `<name_dir>/`).
     - `mode`: `"100644"`.
     - `type`: `"blob"`.
     - `content`: inline UTF-8 file content.
   - **Step 4:** Post commit `POST /repos/{owner}/{repo}/git/commits` with message, tree SHA, and parent `[headSha]`.
   - **Step 5:** Update reference `PATCH /repos/{owner}/{repo}/git/refs/heads/{branch}` with `sha: newCommitSha` and `"force": false`.
   - **Race Handling:** If Step 5 returns HTTP 409 or 422 (`REF_CONFLICT`, indicating another push moved the branch), reload HEAD and retry tree rebase (up to 3 attempts).

3. **Empty Repository Bootstrap:**
   - On a freshly initialized GitHub repository with 0 commits, the Git Data API cannot create trees because no HEAD commit or branch ref exists.
   - When `GET /repos/{owner}/{repo}/git/ref/heads/{branch}` returns HTTP 404 or an empty repo indicator, the committer calls `bootstrapEmptyRepo`:
     - Creates an initial `README.md` at the repo root via the Contents API (`PUT /repos/{owner}/{repo}/contents/README.md`) with message `"Initial commit from HackerSync"`.
     - This creates the default branch (`main`) and initial commit, after which the Git Data API functions normally.

4. **GraphQL `createCommitOnBranch` Evaluation:**
   - While GraphQL's `createCommitOnBranch` is a convenient single-call mutation with `expectedHeadOid`, it also fails on empty repositories and requires GraphQL query boilerplate.
   - The REST Git Data API remains the most dependable, transparent, and debuggable choice for v1.

## Consequences

- **Pros:**
  - True atomic commits: all problem files (code + README) always land together in one commit.
  - Safe: `force: false` is hardcoded; deletions are impossible; path safety assertions are enforced before any tree payload is sent.
  - Automatic handling of empty throwaway repos during onboarding.
- **Cons:**
  - Multi-step REST sequence requires sequential network calls (mitigated by serialized push lock and ref conflict retries).
