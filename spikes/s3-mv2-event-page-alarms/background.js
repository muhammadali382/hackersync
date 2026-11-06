// HackerSync Spike 3: MV2 Non-Persistent Background Event Page + Alarms
// Demonstrates:
// 1. In-memory state is destroyed when the event page terminates/unloads.
// 2. browser.alarms wakes the event page up via top-level synchronous listener.
// 3. Job state persists in browser.storage.local and successfully resumes.

// Ephemeral in-memory variables: destroyed whenever the background script unloads!
const IN_MEMORY_SESSION_ID = Math.random().toString(36).slice(2, 8);
const IN_MEMORY_BOOT_TIME = new Date().toISOString();

// Helper to append diagnostic logs to storage.local
async function appendLifecycleLog(eventType, details = {}) {
  try {
    const data = await browser.storage.local.get({ s3_logs: [], s3_lifecycle: { bootCount: 0 } });
    const logs = data.s3_logs;
    logs.unshift({
      timestamp: new Date().toISOString(),
      sessionId: IN_MEMORY_SESSION_ID,
      eventType,
      details
    });
    if (logs.length > 50) logs.pop();

    await browser.storage.local.set({ s3_logs: logs });
  } catch (err) {
    console.error('[Spike 3] Storage log error:', err);
  }
}

// Record cold boot on every fresh evaluation of this script
(async function recordBoot() {
  try {
    const data = await browser.storage.local.get({ s3_lifecycle: { bootCount: 0 } });
    const bootCount = (data.s3_lifecycle.bootCount || 0) + 1;
    await browser.storage.local.set({
      s3_lifecycle: {
        bootCount,
        lastBootTime: IN_MEMORY_BOOT_TIME,
        lastSessionId: IN_MEMORY_SESSION_ID
      }
    });
    await appendLifecycleLog('COLD_BOOT', {
      bootCount,
      bootTime: IN_MEMORY_BOOT_TIME
    });
  } catch (err) {
    console.error('[Spike 3] recordBoot error:', err);
  }
})();

// CRITICAL: Top-level synchronous alarm listener
browser.alarms.onAlarm.addListener(async (alarm) => {
  await appendLifecycleLog('ALARM_TRIGGERED', {
    alarmName: alarm.name,
    scheduledTime: alarm.scheduledTime,
    triggerTime: Date.now()
  });

  if (alarm.name === 's3_job_alarm') {
    await handleJobAlarm();
  }
});

// Alarm job resumption logic
async function handleJobAlarm() {
  const data = await browser.storage.local.get('s3_active_job');
  const job = data.s3_active_job;

  if (!job) {
    await appendLifecycleLog('ALARM_NO_JOB_FOUND');
    return;
  }

  if (job.status !== 'WAITING_FOR_ALARM') {
    await appendLifecycleLog('ALARM_JOB_NOT_WAITING', { currentStatus: job.status });
    return;
  }

  const now = Date.now();
  const isColdBootResume = (job.createdInSessionId !== IN_MEMORY_SESSION_ID);

  const updatedJob = {
    ...job,
    status: 'RESUMED_SUCCESSFULLY',
    step: 2,
    resumedAt: now,
    resumedInSessionId: IN_MEMORY_SESSION_ID,
    elapsedMs: now - job.createdAt,
    coldBootResumed: isColdBootResume
  };

  await browser.storage.local.set({ s3_active_job: updatedJob });
  await appendLifecycleLog('JOB_RESUMED_FROM_STORAGE', {
    jobId: job.id,
    createdInSession: job.createdInSessionId,
    resumedInSession: IN_MEMORY_SESSION_ID,
    isColdBootResume,
    elapsedMs: updatedJob.elapsedMs
  });
}

// Message listener for popup interactions
browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'START_JOB') {
    startTestJob(message.delaySeconds || 15)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (message.type === 'GET_DIAGNOSTICS') {
    getDiagnostics()
      .then((diag) => sendResponse(diag))
      .catch((err) => sendResponse({ error: err.message }));
    return true;
  }

  if (message.type === 'RESET') {
    resetSpikeState()
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }
});

async function startTestJob(delaySeconds = 15) {
  const now = Date.now();
  const targetWakeup = now + (delaySeconds * 1000);

  const newJob = {
    id: `fake-job-${now}`,
    status: 'WAITING_FOR_ALARM',
    step: 1,
    delaySeconds,
    createdAt: now,
    targetWakeup,
    createdInSessionId: IN_MEMORY_SESSION_ID,
    createdInBootTime: IN_MEMORY_BOOT_TIME
  };

  await browser.storage.local.set({ s3_active_job: newJob });

  // Schedule alarm
  browser.alarms.create('s3_job_alarm', {
    when: targetWakeup
  });

  await appendLifecycleLog('JOB_STARTED', {
    jobId: newJob.id,
    delaySeconds,
    targetWakeup
  });

  return { success: true, job: newJob, inMemorySessionId: IN_MEMORY_SESSION_ID };
}

async function getDiagnostics() {
  const data = await browser.storage.local.get(['s3_active_job', 's3_logs', 's3_lifecycle']);
  const alarms = await browser.alarms.getAll();

  return {
    inMemorySessionId: IN_MEMORY_SESSION_ID,
    inMemoryBootTime: IN_MEMORY_BOOT_TIME,
    lifecycle: data.s3_lifecycle || {},
    activeJob: data.s3_active_job || null,
    pendingAlarms: alarms.map(a => ({ name: a.name, scheduledTime: a.scheduledTime })),
    logs: data.s3_logs || []
  };
}

async function resetSpikeState() {
  await browser.alarms.clearAll();
  await browser.storage.local.remove(['s3_active_job', 's3_logs']);
  await appendLifecycleLog('RESET_TRIGGERED');
}
