import { createGitHubClient } from '../adapters/github/api.ts';
import { createGitDataCommitter } from '../adapters/github/committer.ts';
import { createHackerRankClient } from '../adapters/hackerrank/client.ts';
import { attachSubmissionDetector, findFallbackSubmission } from '../adapters/hackerrank/detect.ts';
import { alarmsPort } from '../platform/alarms.ts';
import { badgePort } from '../platform/badge.ts';
import { systemClock as clockPort } from '../platform/clock.ts';
import { messagingPort } from '../platform/messaging.ts';
import { notificationsPort } from '../platform/notifications.ts';
import { systemRandom as randomPort } from '../platform/random.ts';
import { storagePort } from '../platform/storage.ts';
import { webRequestPort } from '../platform/webRequest.ts';
import { EXTENSION_VERSION, GITHUB_AUTH_ALARM_NAME } from '../shared/constants.ts';
import { DiagnosticsRingBuffer } from '../shared/diagnostics.ts';
import { createLogger, type LogEntry } from '../shared/logger.ts';
import { getAuthState, handleAuthAlarm } from './auth-flow.ts';
import { createBulkImportExecutor } from './bulk-import.ts';
import { DiagnosticsStore } from './diagnostics-store.ts';
import { runStorageMigrations } from './migrations.ts';
import { createSyncOrchestrator } from './orchestrator.ts';
import { createRouter } from './router.ts';
import { createSyncScheduler } from './scheduler.ts';

export { EXTENSION_VERSION };

// Diagnostics & Logging infrastructure
const diagnosticsBuffer = new DiagnosticsRingBuffer(500);
const diagnosticsStore = new DiagnosticsStore(storagePort, diagnosticsBuffer);

// Populate diagnostics from storage on startup
void diagnosticsStore.load();

const logger = createLogger({
  clock: clockPort,
  sink: (entry: LogEntry) => {
    void diagnosticsStore.record(entry);
  },
});

void runStorageMigrations(storagePort, logger);

let detectorHandle: ReturnType<typeof attachSubmissionDetector> | null = null;

function buildHackerRankClient(minIntervalMs = 0) {
  return createHackerRankClient({
    minIntervalMs,
    clock: clockPort,
    csrfTokenProvider: () => detectorHandle?.getEphemeralCsrfToken() ?? null,
  });
}

const orchestrator = createSyncOrchestrator({
  storage: storagePort,
  alarms: alarmsPort,
  notifications: notificationsPort,
  badge: badgePort,
  clock: clockPort,
  random: randomPort,
  logger,
  createHackerRankClient: buildHackerRankClient,
  createGitHubClients: async () => {
    const auth = await getAuthState(storagePort);
    if (!auth || !auth.token) {
      return null;
    }
    const client = createGitHubClient({
      clock: clockPort,
      tokenProvider: () => {
        if (auth.expiresAt !== undefined && clockPort.now() >= auth.expiresAt) {
          return null;
        }
        return auth.token;
      },
    });
    return {
      client,
      committer: createGitDataCommitter(client),
    };
  },
});

const scheduler = createSyncScheduler({
  alarms: alarmsPort,
  orchestrator,
  logger,
});

// Top-level synchronous listener registered for MV2 event page webRequest lifecycle
detectorHandle = attachSubmissionDetector({
  webRequestPort,
  clock: clockPort,
  logger,
  onSubmissionDetected: async (detected) => {
    await scheduler.enqueueAndRun({
      submissionId: String(detected.submission.id),
      slug: detected.slug,
      contestSlug: detected.contestSlug,
    });
  },
  onFallbackNeeded: async (hint) => {
    const hrClient = buildHackerRankClient();
    const fallback = await findFallbackSubmission(hrClient, {
      contestSlug: hint.contestSlug,
      slug: hint.slug,
      submittedAtMs: hint.submittedAtMs,
    });
    if (fallback.ok && fallback.value.found) {
      await scheduler.enqueueAndRun({
        submissionId: String(fallback.value.candidate.submissionId),
        slug: hint.slug,
        contestSlug: hint.contestSlug,
      });
    }
  },
});

// Top-level synchronous listener registered for MV2 event page alarms lifecycle
alarmsPort.onAlarm((alarm) => {
  if (alarm.name === GITHUB_AUTH_ALARM_NAME) {
    void handleAuthAlarm({
      storage: storagePort,
      alarms: alarmsPort,
      clock: clockPort,
    });
    return;
  }
  void scheduler.handleAlarm(alarm);
});

// Resume any pending/interrupted jobs when background wakes up
void scheduler.resumePending();

const bulkImport = createBulkImportExecutor({
  storage: storagePort,
  notifications: notificationsPort,
  badge: badgePort,
  clock: clockPort,
  logger,
  createHackerRankClient: () => buildHackerRankClient(400),
  createGitHubClients: async (onRateLimit) => {
    const auth = await getAuthState(storagePort);
    if (!auth || !auth.token) {
      return null;
    }
    const client = createGitHubClient({
      onRateLimit,
      clock: clockPort,
      tokenProvider: () => {
        if (auth.expiresAt !== undefined && clockPort.now() >= auth.expiresAt) {
          return null;
        }
        return auth.token;
      },
    });
    return {
      client,
      committer: createGitDataCommitter(client),
    };
  },
});

// Register IPC request router
const router = createRouter({
  storage: storagePort,
  alarms: alarmsPort,
  clock: clockPort,
  logger,
  diagnostics: diagnosticsBuffer,
  version: EXTENSION_VERSION,
  bulkImport,
  listJobs: orchestrator.listJobs,
  resumeSync: scheduler.scheduleFlush,
});

messagingPort.onMessage(router);
