// HackerSync Spike 3: Popup Controller for Event Page & Alarms

const bootCountBadge = document.getElementById('boot-count');
const currentSessionCode = document.getElementById('current-session');
const jobBadge = document.getElementById('job-badge');
const jobDetails = document.getElementById('job-details');
const startJobBtn = document.getElementById('start-job-btn');
const refreshBtn = document.getElementById('refresh-btn');
const resetBtn = document.getElementById('reset-btn');
const logDisplay = document.getElementById('log-display');

async function renderDiagnostics() {
  try {
    const diag = await browser.runtime.sendMessage({ type: 'GET_DIAGNOSTICS' });
    if (!diag) return;

    // Session and boot count
    const bootCount = diag.lifecycle?.bootCount || 0;
    bootCountBadge.textContent = `${bootCount} cold boot${bootCount === 1 ? '' : 's'}`;
    currentSessionCode.textContent = diag.inMemorySessionId || 'none';

    // Active job
    const job = diag.activeJob;
    if (!job) {
      jobBadge.className = 'badge badge-idle';
      jobBadge.textContent = 'NO ACTIVE JOB';
      jobDetails.textContent = 'No job active. Click "Start Fake Job (15s Alarm)" below.';
    } else if (job.status === 'WAITING_FOR_ALARM') {
      const remainingSeconds = Math.max(0, Math.round((job.targetWakeup - Date.now()) / 1000));
      jobBadge.className = 'badge badge-wait';
      jobBadge.textContent = `WAITING FOR ALARM (~${remainingSeconds}s)`;

      const pendingAlarms = diag.pendingAlarms?.map(a => a.name).join(', ') || 'none';
      jobDetails.textContent = `Job ID: ${job.id}\nCreated In Session: ${job.createdInSessionId}\nPending Alarms: ${pendingAlarms}\nRule: If the 15-second alarm does not fire immediately, wait up to 2 minutes (Firefox event page alarm batching) and report observed delay.`;
    } else if (job.status === 'RESUMED_SUCCESSFULLY') {
      jobBadge.className = 'badge badge-ok';
      jobBadge.textContent = 'RESUMED FROM STORAGE';

      const coldBootLabel = job.coldBootResumed ? 'YES (Fresh Context)' : 'NO (Script was not terminated)';
      const elapsedSec = (job.elapsedMs / 1000).toFixed(2);

      jobDetails.textContent = `Job ID: ${job.id}\nCreated In Session: ${job.createdInSessionId}\nResumed In Session: ${job.resumedInSessionId}\nCold Boot Resumed: ${coldBootLabel}\nObserved Elapsed Time: ${elapsedSec}s\nStep: ${job.step} of 2 completed`;
    }

    // Event log stream
    if (diag.logs && diag.logs.length > 0) {
      logDisplay.textContent = JSON.stringify(diag.logs.slice(0, 15), null, 2);
    } else {
      logDisplay.textContent = 'No logs recorded yet.';
    }
  } catch (err) {
    console.error('Failed to render diagnostics:', err);
  }
}

// React immediately to storage changes
browser.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.s3_active_job || changes.s3_logs || changes.s3_lifecycle)) {
    renderDiagnostics();
  }
});

startJobBtn.addEventListener('click', async () => {
  startJobBtn.disabled = true;
  try {
    const res = await browser.runtime.sendMessage({ type: 'START_JOB', delaySeconds: 15 });
    if (res && res.success) {
      await renderDiagnostics();
    }
  } catch (err) {
    alert(`Error starting job: ${err.message}`);
  } finally {
    startJobBtn.disabled = false;
  }
});

refreshBtn.addEventListener('click', () => {
  renderDiagnostics();
});

resetBtn.addEventListener('click', async () => {
  if (confirm('Clear job state and logs?')) {
    await browser.runtime.sendMessage({ type: 'RESET' });
    await renderDiagnostics();
  }
});

// Periodic timer to update countdown while popup is open
setInterval(renderDiagnostics, 2000);

// Initial render
renderDiagnostics();
