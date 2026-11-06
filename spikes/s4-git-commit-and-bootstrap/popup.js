// HackerSync Spike 4: Popup Logic
// Hard rules:
// - Token is NEVER read by the popup; popup reads only the boolean `s4_has_token` flag from storage.local.
// - Background script saves and manages the token securely in storage.local.
// - Tokens are NEVER logged, printed, or rendered.

const tokenStatus = document.getElementById('token-status');
const patInput = document.getElementById('pat-input');
const saveTokenBtn = document.getElementById('save-token-btn');
const forgetTokenBtn = document.getElementById('forget-token-btn');

const repoOwner = document.getElementById('repo-owner');
const repoName = document.getElementById('repo-name');
const repoBranch = document.getElementById('repo-branch');
const strategySelect = document.getElementById('strategy-select');
const dryRunBtn = document.getElementById('dry-run-btn');
const executeBtn = document.getElementById('execute-btn');
const planOutput = document.getElementById('plan-output');

async function checkTokenStatus() {
  const data = await browser.storage.local.get(['s4_has_token']);
  if (data.s4_has_token) {
    tokenStatus.className = 'badge badge-ok';
    tokenStatus.textContent = 'Fine-Grained PAT Active';
  } else {
    tokenStatus.className = 'badge badge-warn';
    tokenStatus.textContent = 'No Token in storage.local';
  }
}

saveTokenBtn.addEventListener('click', async () => {
  const token = (patInput.value || '').trim();
  if (!token) {
    alert('Please paste a GitHub personal access token.');
    return;
  }

  // Clear UI input immediately for security
  patInput.value = '';

  try {
    const res = await browser.runtime.sendMessage({
      type: 'SAVE_TOKEN',
      token: token
    });

    if (res && res.success) {
      await checkTokenStatus();
      alert('Fine-grained sandbox PAT saved securely in storage.local.');
    } else {
      alert(`Failed to save token: ${res?.error || 'Unknown error'}`);
    }
  } catch (err) {
    alert(`Communication error: ${err.message}`);
  }
});

forgetTokenBtn.addEventListener('click', async () => {
  if (confirm('Delete saved fine-grained PAT from storage.local?')) {
    try {
      const res = await browser.runtime.sendMessage({ type: 'FORGET_TOKEN' });
      if (res && res.success) {
        await checkTokenStatus();
        alert('Token removed from storage.local.');
      }
    } catch (err) {
      alert(`Error removing token: ${err.message}`);
    }
  }
});

dryRunBtn.addEventListener('click', async () => {
  dryRunBtn.disabled = true;
  planOutput.textContent = 'Generating dry-run blueprint...';

  try {
    const selected = strategySelect.value;
    const res = await browser.runtime.sendMessage({
      type: 'VALIDATE_DRY_RUN',
      params: {
        owner: repoOwner.value.trim() || 'example-owner',
        repo: repoName.value.trim() || 'hackersync-sandbox-test',
        branch: repoBranch.value.trim() || 'main',
        strategy: selected
      }
    });

    if (res && res.success) {
      planOutput.textContent = JSON.stringify(res, null, 2);
    } else {
      planOutput.textContent = `Dry run error: ${res?.error || 'Unknown error'}`;
    }
  } catch (err) {
    planOutput.textContent = `Communication error: ${err.message}`;
  } finally {
    dryRunBtn.disabled = false;
  }
});

executeBtn.addEventListener('click', async () => {
  const owner = repoOwner.value.trim();
  const repo = repoName.value.trim();
  const branch = repoBranch.value.trim() || 'main';
  const strategy = strategySelect.value;

  if (!owner) {
    alert('Please enter your GitHub Username / Owner.');
    return;
  }
  if (!repo) {
    alert('Please enter the Target Sandbox Repo Name.');
    return;
  }
  if (!repo.toLowerCase().includes('sandbox')) {
    alert('Refusing execution: Repository name must contain "sandbox" (e.g. "hackersync-sandbox-test") to protect real repositories.');
    return;
  }

  const stepName = strategySelect.options[strategySelect.selectedIndex].text;
  const confirmMsg = `Ready to execute:\n${stepName}\nTarget: ${owner}/${repo} (branch: ${branch})\n\nProceed?`;
  if (!confirm(confirmMsg)) {
    return;
  }

  executeBtn.disabled = true;
  planOutput.textContent = `Executing ${stepName} against ${owner}/${repo}...`;

  try {
    const res = await browser.runtime.sendMessage({
      type: 'EXECUTE_COMMIT',
      params: { owner, repo, branch, strategy }
    });

    if (res && res.success) {
      planOutput.textContent = JSON.stringify(res, null, 2);
    } else {
      planOutput.textContent = `Execution failed: ${res?.error || 'Unknown error'}`;
    }
  } catch (err) {
    planOutput.textContent = `Communication error: ${err.message}`;
  } finally {
    executeBtn.disabled = false;
  }
});

browser.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.s4_has_token) {
    checkTokenStatus();
  }
});

checkTokenStatus();
