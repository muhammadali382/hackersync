// HackerSync Spike 2: GitHub Device Flow (RFC 8628) Background Script
// Hard rules:
// - Zero client secret; token stored ONLY in storage.local; NEVER printed or logged.
// - Compliant with ADR-0003: Top-level listeners, browser.alarms for scheduling,
//   persist state in storage.local before each side effect, no in-memory poll state.

const CLIENT_ID = 'Ov23liq07czKZzdMe8yA';
const GITHUB_DEVICE_CODE_URL = 'https://github.com/login/device/code';
const GITHUB_ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_USER_API_URL = 'https://api.github.com/user';
const ALARM_NAME = 's2_poll_alarm';

// Helper to persist safe flow state in storage.local (NEVER stores token)
async function updateFlowState(patch) {
  const current = (await browser.storage.local.get('s2_flow_state')).s2_flow_state || {};
  const next = { ...current, ...patch };
  await browser.storage.local.set({ s2_flow_state: next });
  return next;
}

// Helper to persist terminal flow state in storage.local, explicitly purging deviceCode per ADR-0002
async function setFlowTerminalState(patch) {
  const current = (await browser.storage.local.get('s2_flow_state')).s2_flow_state || {};
  const next = { ...current, ...patch };
  delete next.deviceCode; // Hard rule: Delete deviceCode on reaching any end state
  await browser.storage.local.set({ s2_flow_state: next });
  return next;
}

// Top-level synchronous listener per ADR-0003
browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    pollAccessToken();
  }
});

// Top-level message listener per ADR-0003
browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'START_DEVICE_FLOW') {
    startDeviceFlow(message.scope || 'read:user')
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ status: 'error', error: err.message }));
    return true;
  }

  if (message.type === 'VERIFY_USER_API') {
    verifyUserApi()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'LOGOUT') {
    (async () => {
      await browser.alarms.clear(ALARM_NAME);
      await browser.storage.local.remove(['s2_github_token', 's2_flow_state', 's2_user_result']);
      sendResponse({ ok: true });
    })();
    return true;
  }
});

// Initialization: check if an active flow needs alarm revival after event page wakeup
ensurePollingResumed();

async function ensurePollingResumed() {
  try {
    const data = await browser.storage.local.get('s2_flow_state');
    const state = data.s2_flow_state;
    if (state && state.status === 'pending_user_authorization') {
      const existing = await browser.alarms.get(ALARM_NAME);
      if (!existing) {
        const intervalMs = state.interval || 5000;
        const elapsed = state.lastPollAt ? Date.now() - new Date(state.lastPollAt).getTime() : Infinity;
        const delay = Math.max(1000, intervalMs - (Number.isFinite(elapsed) ? elapsed : 0));
        browser.alarms.create(ALARM_NAME, { when: Date.now() + delay });
      }
    }
  } catch (err) {
    // Non-fatal init check
  }
}

// Step 1: Request Device Code from GitHub
async function startDeviceFlow(scope = 'read:user') {
  await browser.alarms.clear(ALARM_NAME);

  await updateFlowState({
    status: 'requesting_code',
    scope,
    pollCount: 0,
    lastPollAt: null,
    lastResponseCode: 'none'
  });

  try {
    const res = await fetch(GITHUB_DEVICE_CODE_URL, {
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        client_id: CLIENT_ID,
        scope: scope
      })
    });

    if (!res.ok) {
      const errText = await res.text();
      const errState = {
        status: 'error',
        error: `HTTP ${res.status}: ${errText}`,
        lastResponseCode: `http_${res.status}`
      };
      await updateFlowState(errState);
      return errState;
    }

    const data = await res.json();
    const expiresInSeconds = data.expires_in || 900;
    const intervalSeconds = data.interval || 5;

    const flowState = {
      status: 'pending_user_authorization',
      deviceCode: data.device_code,
      userCode: data.user_code,
      verificationUri: data.verification_uri || 'https://github.com/login/device',
      expiresIn: expiresInSeconds,
      expiresAt: Date.now() + expiresInSeconds * 1000,
      interval: intervalSeconds * 1000, // stored in ms
      scope: scope,
      startedAt: Date.now(),
      pollCount: 0,
      lastPollAt: null,
      lastResponseCode: 'none'
    };

    // Persist to storage.local BEFORE setting the alarm (per ADR-0003)
    await updateFlowState(flowState);

    // Schedule first poll using browser.alarms
    await schedulePollAlarm(flowState.interval);

    return flowState;
  } catch (err) {
    const errState = {
      status: 'error',
      error: err.message,
      lastResponseCode: 'network_error'
    };
    await updateFlowState(errState);
    return errState;
  }
}

// Step 2: Schedule next poll via browser.alarms
async function schedulePollAlarm(delayMs) {
  await browser.alarms.clear(ALARM_NAME);
  const minDelay = Math.max(delayMs, 1000);
  browser.alarms.create(ALARM_NAME, { when: Date.now() + minDelay });
}

// Step 3: Alarm handler executing token poll
async function pollAccessToken() {
  const current = (await browser.storage.local.get('s2_flow_state')).s2_flow_state;
  if (!current || current.status !== 'pending_user_authorization') {
    return;
  }

  // Check expiration
  if (current.expiresAt && Date.now() > current.expiresAt) {
    await browser.alarms.clear(ALARM_NAME);
    await setFlowTerminalState({
      status: 'expired',
      lastResponseCode: 'expired_token',
      error: 'Device code expired. Please request a new code.'
    });
    return;
  }

  const pollCount = (current.pollCount || 0) + 1;
  const lastPollAt = new Date().toISOString();

  // Persist poll count and timestamp BEFORE network side-effect (per ADR-0003)
  await updateFlowState({
    pollCount,
    lastPollAt
  });

  try {
    const res = await fetch(GITHUB_ACCESS_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        client_id: CLIENT_ID,
        device_code: current.deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
      })
    });

    if (!res.ok) {
      await updateFlowState({
        lastResponseCode: `http_${res.status}`
      });
      await schedulePollAlarm(current.interval);
      return;
    }

    const data = await res.json();

    if (data.error) {
      if (data.error === 'authorization_pending') {
        await updateFlowState({
          lastResponseCode: 'authorization_pending'
        });
        await schedulePollAlarm(current.interval);
        return;
      }

      if (data.error === 'slow_down') {
        // RFC 8628 §3.5: must increase interval by 5 seconds
        const newInterval = (current.interval || 5000) + 5000;
        await updateFlowState({
          interval: newInterval,
          lastResponseCode: 'slow_down'
        });
        await schedulePollAlarm(newInterval);
        return;
      }

      if (data.error === 'expired_token') {
        await browser.alarms.clear(ALARM_NAME);
        await setFlowTerminalState({
          status: 'expired',
          lastResponseCode: 'expired_token',
          error: 'Device code expired. Please request a new code.'
        });
        return;
      }

      if (data.error === 'access_denied') {
        await browser.alarms.clear(ALARM_NAME);
        await setFlowTerminalState({
          status: 'denied',
          lastResponseCode: 'access_denied',
          error: 'User cancelled or denied authorization.'
        });
        return;
      }

      // Other unexpected OAuth error
      await browser.alarms.clear(ALARM_NAME);
      await setFlowTerminalState({
        status: 'error',
        lastResponseCode: data.error,
        error: data.error_description || data.error
      });
      return;
    }

    // Success: Access Token received!
    if (data.access_token) {
      await browser.alarms.clear(ALARM_NAME);

      // MANDATORY RULE: Store token ONLY in storage.local; NEVER print, log, or commit.
      await browser.storage.local.set({ s2_github_token: data.access_token });

      // Record non-sensitive metadata for verification
      const meta = {
        status: 'authorized',
        lastResponseCode: 'authorized',
        tokenStoredInStorageLocal: true,
        tokenLength: data.access_token.length,
        tokenType: data.token_type,
        scopeGranted: data.scope,
        hasExpiresIn: 'expires_in' in data,
        expiresInValue: data.expires_in ?? null,
        hasRefreshToken: 'refresh_token' in data,
        authorizedAt: new Date().toISOString()
      };

      await setFlowTerminalState(meta);

      // Verify token with GET /user
      await verifyUserApi();
    }
  } catch (err) {
    await updateFlowState({
      lastResponseCode: 'network_error'
    });
    await schedulePollAlarm(current.interval);
  }
}

// Step 4: Call GET /user to prove token validity and observe behavior
async function verifyUserApi() {
  const store = await browser.storage.local.get('s2_github_token');
  const token = store.s2_github_token;
  if (!token) {
    await browser.storage.local.set({
      s2_user_result: { success: false, error: 'No token found in storage.local' }
    });
    return;
  }

  try {
    const res = await fetch(GITHUB_USER_API_URL, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      }
    });

    const headers = {
      status: res.status,
      oauthScopes: res.headers.get('x-oauth-scopes'),
      acceptedScopes: res.headers.get('x-accepted-oauth-scopes'),
      rateLimitLimit: res.headers.get('x-ratelimit-limit'),
      rateLimitRemaining: res.headers.get('x-ratelimit-remaining')
    };

    if (res.ok) {
      const user = await res.json();
      const result = {
        success: true,
        httpStatus: res.status,
        login: user.login,
        id: user.id,
        plan: user.plan?.name || null,
        headers
      };
      await browser.storage.local.set({ s2_user_result: result });
    } else {
      const errText = await res.text();
      await browser.storage.local.set({
        s2_user_result: {
          success: false,
          httpStatus: res.status,
          error: errText,
          headers
        }
      });
    }
  } catch (err) {
    await browser.storage.local.set({
      s2_user_result: { success: false, error: err.message }
    });
  }
}
