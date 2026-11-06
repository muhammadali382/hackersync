// HackerSync Spike 1: filterResponseData Pass-Through & Cookie-Only Fetch
// Hard rules:
// - Zero modification or disruption of page traffic; disconnect on error.
// - Zero storage or logging of code, user IDs, or response bodies. Only submissionId and status kept.
// - x-csrf-token is held strictly in-memory (ephemeral) for control comparison and NEVER persisted or logged.

const SUBMISSION_POST_URL = '*://*.hackerrank.com/rest/contests/*/challenges/*/submissions*';

// Ephemeral in-memory CSRF token captured from outgoing request headers (NEVER persisted to storage or logged)
let ephemeralCsrfToken = null;

// Helper to append log entries to storage.local (strictly sanitised)
async function appendLog(category, details) {
  try {
    const data = await browser.storage.local.get({ s1_logs: [] });
    const logs = data.s1_logs;
    logs.unshift({
      timestamp: new Date().toISOString(),
      category,
      details
    });
    // Keep last 50 logs
    if (logs.length > 50) logs.pop();
    await browser.storage.local.set({ s1_logs: logs });
  } catch (err) {
    console.error('[Spike 1] Failed to append log:', err);
  }
}

// Capture x-csrf-token in memory only as a control mechanism
browser.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    try {
      const header = details.requestHeaders?.find(h => h.name.toLowerCase() === 'x-csrf-token');
      if (header && header.value) {
        ephemeralCsrfToken = header.value;
      }
    } catch (_) {}
    return { requestHeaders: details.requestHeaders };
  },
  { urls: ['*://*.hackerrank.com/*'] },
  ['blocking', 'requestHeaders']
);

// Top-level synchronous listener registration for response pass-through
browser.webRequest.onBeforeRequest.addListener(
  function (details) {
    // Only intercept POST submissions
    if (details.method !== 'POST') {
      return {};
    }

    try {
      const filter = browser.webRequest.filterResponseData(details.requestId);
      const chunks = [];

      // MANDATORY GUARDRAIL: Write bytes back immediately (pure pass-through)
      filter.ondata = (event) => {
        try {
          filter.write(event.data);
          chunks.push(new Uint8Array(event.data));
        } catch (e) {
          // If write fails, disconnect immediately to avoid page hang
          filter.disconnect();
        }
      };

      filter.onerror = () => {
        try {
          filter.disconnect();
        } catch (_) {}
        appendLog('filter_error', { url: details.url, status: 'filter_onerror_called' });
      };

      filter.onstop = async () => {
        try {
          try {
            filter.close();
          } catch (_) {}
          try {
            filter.disconnect();
          } catch (_) {}

          const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
          const merged = new Uint8Array(totalLen);
          let offset = 0;
          for (const c of chunks) {
            merged.set(c, offset);
            offset += c.length;
          }

          let text = '';
          let parsed = null;

          // Try standard UTF-8 decode
          try {
            text = new TextDecoder('utf-8').decode(merged);
            parsed = JSON.parse(text);
          } catch (jsonErr) {
            // Check for gzip compression
            if (typeof DecompressionStream !== 'undefined') {
              try {
                const ds = new DecompressionStream('gzip');
                const writer = ds.writable.getWriter();
                writer.write(merged);
                writer.close();
                const resp = new Response(ds.readable);
                text = await resp.text();
                parsed = JSON.parse(text);
              } catch (_) {}
            }
          }

          // HARD PRIVACY RULE: Retain ONLY submission id, slugs, and status (never code, never user id, never body)
          if (parsed && parsed.model) {
            const captured = {
              submissionId: parsed.model.id,
              slug: parsed.model.slug || parsed.model.challenge_slug || 'problem',
              contestSlug: parsed.model.contest_slug || 'master',
              status: parsed.model.status
            };

            await browser.storage.local.set({ s1_last_captured: captured });
            await appendLog('submission_captured', captured);

            // Test whether a background fetch using ONLY cookies (no x-csrf-token) succeeds
            await runCookieOnlyCheck(captured.contestSlug, captured.slug, captured.submissionId);
          } else {
            await appendLog('stream_parsed_no_model', {
              bytesRead: totalLen,
              parsedSuccess: Boolean(parsed)
            });
          }
        } catch (err) {
          try {
            filter.disconnect();
          } catch (_) {}
          await appendLog('onstop_exception', { message: err.message });
        }
      };
    } catch (err) {
      appendLog('listener_exception', { message: err.message });
    }

    return {};
  },
  { urls: [SUBMISSION_POST_URL] },
  ['blocking']
);

// Check whether background fetch works with cookies alone (no x-csrf-token)
// Control: if cookie-only fails, repeat with in-memory ephemeral x-csrf-token
async function runCookieOnlyCheck(contestSlug, slug, submissionId) {
  const results = {
    testedAt: new Date().toISOString(),
    singleSubmissionCookieOnly: null,
    globalHistoryCookieOnly: null,
    csrfControlCheck: null
  };

  const singleUrl = `https://www.hackerrank.com/rest/contests/${contestSlug}/challenges/${slug}/submissions/${submissionId}`;
  const listUrl = `https://www.hackerrank.com/rest/contests/${contestSlug}/submissions?limit=5`;

  // Test 1: Fetch single submission by ID without x-csrf-token header
  try {
    const res = await fetch(singleUrl, {
      method: 'GET',
      credentials: 'include'
    });

    const isJson = res.headers.get('content-type')?.includes('application/json');
    let body = null;
    if (isJson) {
      body = await res.json();
    }

    results.singleSubmissionCookieOnly = {
      status: res.status,
      ok: res.ok,
      hasModel: Boolean(body?.model),
      verdictObserved: body?.model?.status || null,
      csrfHeaderSent: false
    };
  } catch (err) {
    results.singleSubmissionCookieOnly = { error: err.message, csrfHeaderSent: false };
  }

  // Test 2: Fetch recent submissions list without x-csrf-token header
  try {
    const res = await fetch(listUrl, {
      method: 'GET',
      credentials: 'include'
    });

    const isJson = res.headers.get('content-type')?.includes('application/json');
    let body = null;
    if (isJson) {
      body = await res.json();
    }

    results.globalHistoryCookieOnly = {
      status: res.status,
      ok: res.ok,
      modelsCount: body?.models?.length ?? 0,
      totalReported: body?.total ?? null,
      csrfHeaderSent: false
    };
  } catch (err) {
    results.globalHistoryCookieOnly = { error: err.message, csrfHeaderSent: false };
  }

  // Outcome evaluation per strict rules:
  // 1. "cookie-only worked"
  // 2. "CSRF needed"
  // 3. "no token captured (inconclusive)"
  const cookieOnlyWorked = Boolean(results.singleSubmissionCookieOnly?.ok && results.globalHistoryCookieOnly?.ok);

  if (cookieOnlyWorked) {
    results.csrfControlCheck = {
      outcome: 'cookie-only worked',
      diagnosis: 'cookie-only worked',
      tokenAvailableInMemory: Boolean(ephemeralCsrfToken)
    };
  } else if (!ephemeralCsrfToken) {
    // In-memory token absent (e.g. background page unloaded or no POST captured in current session)
    // Rule: A missing in-memory token must never be reported as "token required"
    results.csrfControlCheck = {
      outcome: 'no token captured (inconclusive)',
      diagnosis: 'no token captured (inconclusive)',
      tokenAvailableInMemory: false
    };
  } else {
    // Ephemeral CSRF token is available in memory: test control requests
    let ctrlSingleOk = false;
    let ctrlGlobalOk = false;
    let ctrlSingleStatus = null;
    let ctrlGlobalStatus = null;

    try {
      const ctrlSingleRes = await fetch(singleUrl, {
        method: 'GET',
        credentials: 'include',
        headers: { 'x-csrf-token': ephemeralCsrfToken }
      });
      ctrlSingleStatus = ctrlSingleRes.status;
      ctrlSingleOk = ctrlSingleRes.ok;
    } catch (_) {}

    try {
      const ctrlListRes = await fetch(listUrl, {
        method: 'GET',
        credentials: 'include',
        headers: { 'x-csrf-token': ephemeralCsrfToken }
      });
      ctrlGlobalStatus = ctrlListRes.status;
      ctrlGlobalOk = ctrlListRes.ok;
    } catch (_) {}

    if (ctrlSingleOk || ctrlGlobalOk) {
      results.csrfControlCheck = {
        outcome: 'CSRF needed',
        diagnosis: 'CSRF needed',
        tokenAvailableInMemory: true,
        singleSubmissionWithCsrfStatus: ctrlSingleStatus,
        globalHistoryWithCsrfStatus: ctrlGlobalStatus
      };
    } else {
      // Both cookie-only and with-CSRF failed -> inconclusive
      results.csrfControlCheck = {
        outcome: 'no token captured (inconclusive)',
        diagnosis: 'no token captured (inconclusive)',
        tokenAvailableInMemory: true,
        singleSubmissionWithCsrfStatus: ctrlSingleStatus,
        globalHistoryWithCsrfStatus: ctrlGlobalStatus,
        note: 'Both cookie-only and with-CSRF failed (cookies not sent or session expired)'
      };
    }
  }

  await browser.storage.local.set({ s1_cookie_check: results });
  await appendLog('cookie_check_complete', {
    singleOk: results.singleSubmissionCookieOnly?.ok,
    singleStatus: results.singleSubmissionCookieOnly?.status,
    globalOk: results.globalHistoryCookieOnly?.ok,
    globalStatus: results.globalHistoryCookieOnly?.status,
    outcome: results.csrfControlCheck?.outcome,
    diagnosis: results.csrfControlCheck?.diagnosis
  });
}

// Listen for messages from popup (e.g. manual fetch test)
browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'RUN_MANUAL_COOKIE_CHECK') {
    runCookieOnlyCheck(message.contestSlug || 'master', message.slug || 'problem', message.submissionId)
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true; // Keep sendResponse open
  }
});
