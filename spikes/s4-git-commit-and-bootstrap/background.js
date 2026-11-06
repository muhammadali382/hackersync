// HackerSync Spike 4: Git Commit & Bootstrap Background Script
// Hard rules:
// - DO NOT execute against real repositories.
// - Tokens are read ONLY from storage.local and NEVER printed or logged.
// - Popup NEVER reads the token; only s4_has_token boolean flag is exposed to UI.
// - Default state is DRY RUN.

async function getToken() {
  // S4 uses strictly s4_github_token; zero fallback to s2_github_token
  const data = await browser.storage.local.get(['s4_github_token']);
  return data.s4_github_token || null;
}

// Dry run simulator: Validates payload structure and displays API plan without sending mutation
async function simulateDryRun(params) {
  const { owner, repo, branch = 'main', strategy = 'bootstrap' } = params;
  const token = await getToken();

  if (strategy === 'bootstrap') {
    return {
      success: true,
      strategy: 'bootstrap',
      hasTokenStored: Boolean(token),
      plan: {
        step: 'Contents API PUT request',
        endpoint: `PUT https://api.github.com/repos/${owner}/${repo}/contents/README.md`,
        body: {
          message: 'Initial commit from HackerSync',
          content: 'btoa("# HackerRank Solutions\\n\\nSynced automatically by HackerSync.\\n")',
          branch: branch
        }
      },
      notes: 'Initializes an empty repository with branch ref and root README.md without needing git clone.'
    };
  }

  const files = [
    {
      path: 'algorithms/warmup/solve-me-first/solution.py',
      content: 'def solveMeFirst(a, b):\n    return a + b\n\nnum1 = int(input())\nnum2 = int(input())\nprint(solveMeFirst(num1, num2))\n'
    },
    {
      path: 'algorithms/warmup/solve-me-first/README.md',
      content: '# Solve Me First\n\n- Problem: https://www.hackerrank.com/challenges/solve-me-first\n- Category: Algorithms > Warmup\n- Solved via: HackerSync\n\n## Task\nComplete the function solveMeFirst to compute the sum of two integers.\n'
    }
  ];

  if (strategy === 'rest') {
    const restPlan = {
      step1_getRef: `GET https://api.github.com/repos/${owner}/${repo}/git/ref/heads/${branch}`,
      step1_emptyCheck: 'If HTTP 404, triggers bootstrapEmptyRepo via PUT /repos/:owner/:repo/contents/README.md',
      step2_getBaseTree: `GET https://api.github.com/repos/${owner}/${repo}/git/commits/{headSha}`,
      step3_createTree: {
        endpoint: `POST https://api.github.com/repos/${owner}/${repo}/git/trees`,
        base_tree: '{baseTreeSha}',
        treeCount: files.length,
        files: files.map(f => ({ path: f.path, mode: '100644', type: 'blob', bytes: f.content.length }))
      },
      step4_createCommit: {
        endpoint: `POST https://api.github.com/repos/${owner}/${repo}/git/commits`,
        message: 'Sync: Solve Me First [Python 3]',
        tree: '{newTreeSha}',
        parents: ['{headSha}']
      },
      step5_updateRef: {
        endpoint: `PATCH https://api.github.com/repos/${owner}/${repo}/git/refs/heads/${branch}`,
        sha: '{newCommitSha}',
        force: false // Hardcoded safety
      }
    };

    return {
      success: true,
      strategy: 'rest',
      hasTokenStored: Boolean(token),
      filesPlanned: files.map(f => ({ path: f.path, bytes: f.content.length })),
      plan: restPlan,
      notes: '5 REST calls; atomic commit of all files into a single tree; force: false prevents overwriting history.'
    };
  }

  if (strategy === 'graphql') {
    const gqlCommitter = new globalThis.GraphQLCommitter(token || 'dummy_token');
    const gqlFiles = [
      {
        path: 'algorithms/warmup/simple-array-sum/solution.py',
        content: 'def simpleArraySum(ar):\n    return sum(ar)\n'
      },
      {
        path: 'algorithms/warmup/simple-array-sum/README.md',
        content: '# Simple Array Sum\n\n- Problem: https://www.hackerrank.com/challenges/simple-array-sum\n'
      }
    ];
    const gqlPlan = gqlCommitter.buildMutation(
      owner,
      repo,
      branch,
      '0000000000000000000000000000000000000000',
      'Sync: Simple Array Sum [Python 3]',
      gqlFiles
    );

    return {
      success: true,
      strategy: 'graphql',
      hasTokenStored: Boolean(token),
      plan: {
        query: gqlPlan.query.trim(),
        variablesSummary: {
          repo: gqlPlan.variables.input.branch.repositoryNameWithOwner,
          branch: gqlPlan.variables.input.branch.branchName,
          headline: gqlPlan.variables.input.message.headline,
          additionCount: gqlPlan.variables.input.fileChanges.additions.length
        }
      },
      notes: 'Requires existing expectedHeadOid; fails on empty repos.'
    };
  }

  throw new Error(`Unknown strategy "${strategy}"`);
}

// Real execution against user-provided sandbox repository
// GUARD: Requires explicit confirmation and non-empty throwaway repo name
async function executeRealCommit(params) {
  const { owner, repo, branch = 'main', strategy = 'bootstrap' } = params;

  const trimmedRepo = (repo || '').trim();
  if (!trimmedRepo) {
    throw new Error('Sandbox repository name cannot be empty');
  }

  const lower = trimmedRepo.toLowerCase();
  // HARD SAFETY RULE: Repository name must explicitly contain "sandbox"
  if (!lower.includes('sandbox')) {
    throw new Error(`Refusing execution: Repository name "${trimmedRepo}" does not contain "sandbox". A dedicated sandbox repository (e.g. "hackersync-sandbox-test") is strictly required to prevent modifying real repositories.`);
  }

  // Refuse known protected repo names
  if (lower === 'hackersync' || lower === 'dotfiles' || lower.includes('portfolio')) {
    throw new Error(`Refusing execution on protected repository name "${trimmedRepo}".`);
  }

  const token = await getToken();
  if (!token) {
    throw new Error('No GitHub access token found in storage.local. Please enter a fine-grained sandbox PAT in the Spike 4 popup.');
  }

  if (strategy === 'bootstrap') {
    const rest = new globalThis.GitDataCommitter(token);
    const res = await rest.bootstrapEmptyRepo(owner, repo, branch);
    return {
      success: true,
      strategy: 'bootstrap',
      action: 'Empty-repo bootstrap via Contents API (PUT /contents/README.md)',
      owner,
      repo,
      branch,
      commitSha: res.commitSha,
      contentSha: res.contentSha,
      message: 'Initial commit created root README.md; branch initialized'
    };
  }

  if (strategy === 'rest') {
    const rest = new globalThis.GitDataCommitter(token);
    const files = [
      {
        path: 'algorithms/warmup/solve-me-first/solution.py',
        content: 'def solveMeFirst(a, b):\n    return a + b\n\nnum1 = int(input())\nnum2 = int(input())\nprint(solveMeFirst(num1, num2))\n'
      },
      {
        path: 'algorithms/warmup/solve-me-first/README.md',
        content: '# Solve Me First\n\n- Problem: https://www.hackerrank.com/challenges/solve-me-first\n- Category: Algorithms > Warmup\n- Solved via: HackerSync Spike 4 REST\n\n## Task\nComplete the function solveMeFirst to compute the sum of two integers.\n'
      }
    ];

    const res = await rest.commitTwoFiles({
      owner,
      repo,
      branch,
      message: 'Sync: Solve Me First [Python 3]',
      files
    });

    return {
      success: true,
      strategy: 'rest',
      action: 'REST Git Data API 5-step atomic commit',
      owner,
      repo,
      branch,
      commitSha: res.commitSha,
      treeSha: res.treeSha,
      bootstrapped: res.bootstrapped,
      attemptsNeeded: res.attemptsNeeded,
      filesCommitted: files.map(f => f.path)
    };
  }

  if (strategy === 'graphql') {
    const rest = new globalThis.GitDataCommitter(token);
    const head = await rest.getHeadRef(owner, repo, branch);
    if (!head.exists || !head.sha) {
      throw new Error('GraphQL createCommitOnBranch requires an existing HEAD commit (empty repo cannot be bootstrapped directly via GraphQL)');
    }

    const gqlFiles = [
      {
        path: 'algorithms/warmup/simple-array-sum/solution.py',
        content: 'def simpleArraySum(ar):\n    return sum(ar)\n'
      },
      {
        path: 'algorithms/warmup/simple-array-sum/README.md',
        content: '# Simple Array Sum\n\n- Problem: https://www.hackerrank.com/challenges/simple-array-sum\n- Category: Algorithms > Warmup\n- Solved via: HackerSync Spike 4 GraphQL\n\n## Task\nGiven an array of integers, find the sum of its elements.\n'
      }
    ];

    const gql = new globalThis.GraphQLCommitter(token);
    const res = await gql.commit(
      owner,
      repo,
      branch,
      head.sha,
      'Sync: Simple Array Sum [Python 3]',
      gqlFiles
    );

    return {
      success: true,
      strategy: 'graphql',
      action: 'GraphQL createCommitOnBranch mutation',
      owner,
      repo,
      branch,
      commitSha: res.commitSha,
      expectedHeadOidUsed: head.sha,
      filesCommitted: gqlFiles.map(f => f.path)
    };
  }

  throw new Error(`Unknown strategy "${strategy}"`);
}

browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'SAVE_TOKEN') {
    const token = (message.token || '').trim();
    if (!token) {
      sendResponse({ success: false, error: 'Token cannot be empty' });
      return false;
    }
    browser.storage.local.set({
      s4_github_token: token,
      s4_has_token: true
    }).then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (message.type === 'FORGET_TOKEN') {
    browser.storage.local.remove('s4_github_token')
      .then(() => browser.storage.local.set({ s4_has_token: false }))
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (message.type === 'VALIDATE_DRY_RUN') {
    simulateDryRun(message.params || {})
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (message.type === 'EXECUTE_COMMIT') {
    executeRealCommit(message.params || {})
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }
});
