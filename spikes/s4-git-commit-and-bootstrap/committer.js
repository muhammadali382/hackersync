// HackerSync Spike 4: GitHub Committer Engine
// Implements:
// 1. REST Git Data API 5-step atomic commit (2 files)
// 2. Empty-repository automatic bootstrap via Contents API
// 3. GraphQL createCommitOnBranch comparison
//
// Hard rules:
// - Zero force pushes; force: false hardcoded; token strictly in storage.local.
// - All fetches use cache: 'no-store' to bypass HTTP/browser cache on ref reads.

const GITHUB_API_BASE = 'https://api.github.com';

class GitDataCommitter {
  constructor(token) {
    this.token = token;
  }

  _headers() {
    return {
      'Authorization': `Bearer ${this.token}`,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json'
    };
  }

  // Step 1: Read HEAD ref to get current commit SHA (bypasses HTTP cache)
  async getHeadRef(owner, repo, branch = 'main') {
    const url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/git/ref/heads/${branch}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: this._headers(),
      cache: 'no-store'
    });

    if (res.status === 404) {
      // Branch does not exist, or repo is completely empty (0 commits)
      return { exists: false, empty: true, sha: null };
    }

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`getHeadRef failed [HTTP ${res.status}]: ${errText}`);
    }

    const data = await res.json();
    return {
      exists: true,
      empty: false,
      sha: data.object.sha
    };
  }

  // Empty Repo Bootstrap: Create initial commit via Contents API
  async bootstrapEmptyRepo(owner, repo, branch = 'main') {
    const url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/contents/README.md`;
    const content = '# HackerRank Solutions\n\nSynced automatically by HackerSync.\n';
    const body = {
      message: 'Initial commit from HackerSync',
      content: btoa(content),
      branch: branch
    };

    const res = await fetch(url, {
      method: 'PUT',
      headers: this._headers(),
      body: JSON.stringify(body),
      cache: 'no-store'
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`bootstrapEmptyRepo failed [HTTP ${res.status}]: ${errText}`);
    }

    const data = await res.json();
    return {
      commitSha: data.commit.sha,
      contentSha: data.content.sha
    };
  }

  // Step 2: Fetch base tree SHA from HEAD commit (bypasses HTTP cache)
  async getBaseTreeSha(owner, repo, commitSha) {
    const url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/git/commits/${commitSha}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: this._headers(),
      cache: 'no-store'
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`getBaseTreeSha failed [HTTP ${res.status}]: ${errText}`);
    }

    const data = await res.json();
    return data.tree.sha;
  }

  // Step 3: Create a new tree containing the solution file and README
  async createTree(owner, repo, baseTreeSha, files) {
    // files: Array<{ path: string, content: string }>
    const tree = files.map(f => ({
      path: f.path,
      mode: '100644', // 100644 for regular file
      type: 'blob',
      content: f.content
    }));

    const body = {
      base_tree: baseTreeSha,
      tree: tree
    };

    const url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/git/trees`;
    const res = await fetch(url, {
      method: 'POST',
      headers: this._headers(),
      body: JSON.stringify(body),
      cache: 'no-store'
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`createTree failed [HTTP ${res.status}]: ${errText}`);
    }

    const data = await res.json();
    return data.sha;
  }

  // Step 4: Create a commit pointing to the new tree
  async createCommit(owner, repo, message, treeSha, parentCommitSha) {
    const body = {
      message: message,
      tree: treeSha,
      parents: parentCommitSha ? [parentCommitSha] : []
    };

    const url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/git/commits`;
    const res = await fetch(url, {
      method: 'POST',
      headers: this._headers(),
      body: JSON.stringify(body),
      cache: 'no-store'
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`createCommit failed [HTTP ${res.status}]: ${errText}`);
    }

    const data = await res.json();
    return data.sha;
  }

  // Step 5: Update the branch ref to point to the new commit (force: false hardcoded!)
  async updateRef(owner, repo, branch, commitSha) {
    const url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/git/refs/heads/${branch}`;
    const body = {
      sha: commitSha,
      force: false // MANDATORY HARD RULE: Never force push!
    };

    const res = await fetch(url, {
      method: 'PATCH',
      headers: this._headers(),
      body: JSON.stringify(body),
      cache: 'no-store'
    });

    if (res.status === 409 || res.status === 422) {
      // Conflict: another commit was pushed concurrently
      return { success: false, conflict: true, httpStatus: res.status };
    }

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`updateRef failed [HTTP ${res.status}]: ${errText}`);
    }

    const data = await res.json();
    return { success: true, conflict: false, ref: data.ref, sha: data.object.sha };
  }

  // Full commit workflow with bootstrap check and conflict retry
  async commitTwoFiles(params) {
    const { owner, repo, branch = 'main', message, files, maxRetries = 3 } = params;

    let head = await this.getHeadRef(owner, repo, branch);
    let bootstrapped = false;

    if (head.empty || !head.exists) {
      // Repo is empty or branch missing: Bootstrap with root README.md
      const boot = await this.bootstrapEmptyRepo(owner, repo, branch);
      head = { exists: true, empty: false, sha: boot.commitSha };
      bootstrapped = true;
    }

    let attempt = 0;
    while (attempt < maxRetries) {
      attempt++;

      const baseTreeSha = await this.getBaseTreeSha(owner, repo, head.sha);
      const newTreeSha = await this.createTree(owner, repo, baseTreeSha, files);
      const newCommitSha = await this.createCommit(owner, repo, message, newTreeSha, head.sha);
      const updateResult = await this.updateRef(owner, repo, branch, newCommitSha);

      if (updateResult.success) {
        return {
          success: true,
          commitSha: newCommitSha,
          treeSha: newTreeSha,
          bootstrapped,
          attemptsNeeded: attempt
        };
      }

      if (updateResult.conflict) {
        // Reload HEAD ref with no-store and retry
        head = await this.getHeadRef(owner, repo, branch);
        continue;
      }
    }

    throw new Error(`Commit failed after ${maxRetries} conflict retries`);
  }
}

// Comparison: GraphQL createCommitOnBranch
class GraphQLCommitter {
  constructor(token) {
    this.token = token;
  }

  // Prepares the GraphQL mutation payload
  buildMutation(owner, repo, branch, expectedHeadOid, message, files) {
    const query = `
      mutation CreateCommitOnBranch($input: CreateCommitOnBranchInput!) {
        createCommitOnBranch(input: $input) {
          commit {
            oid
            url
          }
        }
      }
    `;

    const fileChanges = {
      additions: files.map(f => ({
        path: f.path,
        contents: btoa(f.content)
      }))
    };

    const variables = {
      input: {
        branch: {
          repositoryNameWithOwner: `${owner}/${repo}`,
          branchName: branch
        },
        message: {
          headline: message
        },
        expectedHeadOid: expectedHeadOid,
        fileChanges: fileChanges
      }
    };

    return { query, variables };
  }

  // Executes GraphQL mutation
  async commit(owner, repo, branch, expectedHeadOid, message, files) {
    const { query, variables } = this.buildMutation(owner, repo, branch, expectedHeadOid, message, files);

    const res = await fetch(`${GITHUB_API_BASE}/graphql`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.token}`,
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28'
      },
      body: JSON.stringify({ query, variables }),
      cache: 'no-store'
    });

    const json = await res.json();
    if (json.errors) {
      throw new Error(`GraphQL commit failed: ${JSON.stringify(json.errors)}`);
    }

    return {
      success: true,
      commitSha: json.data?.createCommitOnBranch?.commit?.oid
    };
  }
}

// Make accessible to background script in MV2 environment
globalThis.GitDataCommitter = GitDataCommitter;
globalThis.GraphQLCommitter = GraphQLCommitter;
