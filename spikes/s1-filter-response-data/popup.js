async function render() {
  const data = await browser.storage.local.get(['s1_last_captured', 's1_cookie_check']);

  const capStatus = document.getElementById('captured-status');
  const capJson = document.getElementById('captured-json');
  if (data.s1_last_captured) {
    const c = data.s1_last_captured;
    capStatus.className = 'badge badge-ok';
    capStatus.textContent = `Captured ID: ${c.submissionId} (${c.status})`;
    capJson.textContent = JSON.stringify(c, null, 2);
  } else {
    capStatus.className = 'badge badge-wait';
    capStatus.textContent = 'No submission captured yet';
    capJson.textContent = 'Submit code on HackerRank to observe stream interception...';
  }

  const cookieStatus = document.getElementById('cookie-status');
  const cookieJson = document.getElementById('cookie-json');
  if (data.s1_cookie_check) {
    const cc = data.s1_cookie_check;
    const ok = cc.singleSubmissionCookieOnly?.ok && cc.globalHistoryCookieOnly?.ok;
    cookieStatus.className = ok ? 'badge badge-ok' : 'badge badge-wait';
    cookieStatus.textContent = ok
      ? 'Outcome: cookie-only worked (HTTP 200)'
      : `Outcome: ${cc.csrfControlCheck?.outcome || 'checked'}`;
    cookieJson.textContent = JSON.stringify(cc, null, 2);
  } else {
    cookieStatus.className = 'badge badge-wait';
    cookieStatus.textContent = 'Awaiting submission capture';
    cookieJson.textContent = 'Results will appear here automatically after submit...';
  }
}

document.getElementById('run-manual-btn').addEventListener('click', async () => {
  const slug = document.getElementById('slug-input').value.trim();
  const submissionId = document.getElementById('id-input').value.trim();
  if (!slug || !submissionId) {
    alert('Please enter both challenge slug and submission ID.');
    return;
  }
  const btn = document.getElementById('run-manual-btn');
  btn.textContent = 'Testing...';
  btn.disabled = true;

  try {
    await browser.runtime.sendMessage({
      type: 'RUN_MANUAL_COOKIE_CHECK',
      contestSlug: 'master',
      slug,
      submissionId
    });
    await render();
  } catch (err) {
    alert('Error running manual test: ' + err.message);
  } finally {
    btn.textContent = 'Test Cookie Fetch';
    btn.disabled = false;
  }
});

document.getElementById('clear-btn').addEventListener('click', async () => {
  await browser.storage.local.remove(['s1_last_captured', 's1_cookie_check', 's1_logs']);
  await render();
});

// Initial render + listen for storage changes
render();
browser.storage.onChanged.addListener(() => {
  render();
});
