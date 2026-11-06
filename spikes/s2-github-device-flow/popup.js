// HackerSync Spike 2: Popup Logic for Device Flow
// RULE: Token is NEVER displayed or logged, only safe metadata and GET /user response.

const startBtn = document.getElementById('start-btn');
const authCard = document.getElementById('auth-card');
const userCodeDisplay = document.getElementById('user-code-display');
const copyBtn = document.getElementById('copy-btn');
const openGithubBtn = document.getElementById('open-github-btn');
const verifiedCard = document.getElementById('verified-card');
const userJson = document.getElementById('user-json');
const recheckBtn = document.getElementById('recheck-btn');
const forgetBtn = document.getElementById('forget-btn');

// Diagnostic UI elements
const pollBadge = document.getElementById('poll-badge');
const pollIntervalVal = document.getElementById('poll-interval-val');
const pollCountVal = document.getElementById('poll-count-val');
const lastPollTimeVal = document.getElementById('last-poll-time-val');
const lastResponseCodeVal = document.getElementById('last-response-code-val');

let currentVerificationUri = 'https://github.com/login/device';
let currentUserCode = '';

async function refreshUI() {
  const data = await browser.storage.local.get(['s2_flow_state', 's2_user_result']);
  const flowState = data.s2_flow_state;
  const userResult = data.s2_user_result;
  const isAuthorized = Boolean(flowState && flowState.status === 'authorized');

  if (isAuthorized) {
    authCard.style.display = 'none';
    verifiedCard.style.display = 'block';

    if (userResult) {
      const safeReport = {
        tokenStoredInStorageLocal: flowState.tokenStoredInStorageLocal ?? true,
        tokenLength: flowState.tokenLength ?? 0,
        scopeGranted: flowState.scopeGranted || 'unknown',
        tokenType: flowState.tokenType || 'bearer',
        // Empirical verification of token expiry fields:
        hasExpiresIn: flowState.hasExpiresIn ?? false,
        expiresInValue: flowState.expiresInValue ?? null,
        hasRefreshToken: flowState.hasRefreshToken ?? false,
        userApiResult: {
          httpStatus: userResult.httpStatus,
          login: userResult.login,
          id: userResult.id,
          plan: userResult.plan,
          headers: userResult.headers
        }
      };
      userJson.textContent = JSON.stringify(safeReport, null, 2);
    } else {
      userJson.textContent = 'Authorized! Verifying token with GET /user in background...';
    }
  } else if (flowState && flowState.status === 'pending_user_authorization') {
    authCard.style.display = 'block';
    verifiedCard.style.display = 'none';
    currentUserCode = flowState.userCode || '---- ----';
    userCodeDisplay.textContent = currentUserCode;
    currentVerificationUri = flowState.verificationUri || 'https://github.com/login/device';

    // Non-secret polling diagnostics
    if (pollCountVal) {
      pollCountVal.textContent = String(flowState.pollCount || 0);
    }
    if (lastPollTimeVal) {
      lastPollTimeVal.textContent = flowState.lastPollAt
        ? new Date(flowState.lastPollAt).toLocaleTimeString()
        : 'Waiting for first poll...';
    }
    if (lastResponseCodeVal) {
      lastResponseCodeVal.textContent = flowState.lastResponseCode || 'none';
    }
    if (pollIntervalVal) {
      pollIntervalVal.textContent = `${Math.round((flowState.interval || 5000) / 1000)}s`;
    }
    if (pollBadge) {
      if (flowState.lastResponseCode === 'slow_down') {
        pollBadge.className = 'badge badge-wait';
        pollBadge.textContent = 'slow_down (backing off +5s)';
      } else if (flowState.lastResponseCode === 'authorization_pending') {
        pollBadge.className = 'badge badge-wait';
        pollBadge.textContent = 'authorization_pending (awaiting approval)';
      } else if (flowState.lastResponseCode?.startsWith('http_')) {
        pollBadge.className = 'badge badge-error';
        pollBadge.textContent = flowState.lastResponseCode;
      } else {
        pollBadge.className = 'badge badge-wait';
        pollBadge.textContent = 'Polling for authorization...';
      }
    }
  } else if (flowState && (flowState.status === 'expired' || flowState.status === 'denied' || flowState.status === 'error')) {
    authCard.style.display = 'block';
    verifiedCard.style.display = 'none';
    currentUserCode = flowState.userCode || '---- ----';
    userCodeDisplay.textContent = currentUserCode;

    if (pollCountVal) pollCountVal.textContent = String(flowState.pollCount || 0);
    if (lastPollTimeVal) {
      lastPollTimeVal.textContent = flowState.lastPollAt
        ? new Date(flowState.lastPollAt).toLocaleTimeString()
        : 'None';
    }
    if (lastResponseCodeVal) {
      lastResponseCodeVal.textContent = flowState.lastResponseCode || flowState.status;
    }
    if (pollBadge) {
      pollBadge.className = 'badge badge-error';
      pollBadge.textContent = flowState.error || `Status: ${flowState.status}`;
    }
  } else {
    authCard.style.display = 'none';
    verifiedCard.style.display = 'none';
  }
}

// React to storage changes automatically as background script updates state
browser.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.s2_flow_state || changes.s2_user_result)) {
    refreshUI();
  }
});

startBtn.addEventListener('click', async () => {
  const selectedScope = document.querySelector('input[name="scope-opt"]:checked')?.value || 'read:user';
  startBtn.disabled = true;
  startBtn.textContent = 'Requesting code...';

  try {
    const res = await browser.runtime.sendMessage({
      type: 'START_DEVICE_FLOW',
      scope: selectedScope
    });

    if (res && res.status === 'pending_user_authorization') {
      refreshUI();
    } else if (res && res.error) {
      alert(`Error starting flow: ${res.error}`);
    }
  } catch (err) {
    alert(`Message error: ${err.message}`);
  } finally {
    startBtn.disabled = false;
    startBtn.textContent = 'Start Device Authorization';
  }
});

copyBtn.addEventListener('click', async () => {
  if (!currentUserCode) return;
  await navigator.clipboard.writeText(currentUserCode);
  const oldText = copyBtn.textContent;
  copyBtn.textContent = 'Copied!';
  setTimeout(() => { copyBtn.textContent = oldText; }, 1500);
});

openGithubBtn.addEventListener('click', () => {
  browser.tabs.create({ url: currentVerificationUri });
});

recheckBtn.addEventListener('click', async () => {
  recheckBtn.disabled = true;
  userJson.textContent = 'Checking GET /user...';
  try {
    await browser.runtime.sendMessage({ type: 'VERIFY_USER_API' });
    await refreshUI();
  } catch (err) {
    userJson.textContent = `Error: ${err.message}`;
  } finally {
    recheckBtn.disabled = false;
  }
});

forgetBtn?.addEventListener('click', async () => {
  if (confirm('Forget and delete GitHub token from storage.local?')) {
    await browser.runtime.sendMessage({ type: 'LOGOUT' });
    await refreshUI();
  }
});

// Initialize on popup open
refreshUI();
