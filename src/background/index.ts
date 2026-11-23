import { alarmsPort } from '../platform/alarms.ts';
import { messagingPort } from '../platform/messaging.ts';
import { storagePort } from '../platform/storage.ts';
import { DiagnosticsRingBuffer } from '../shared/diagnostics.ts';
import { createLogger, type LogEntry } from '../shared/logger.ts';
import { GITHUB_AUTH_ALARM_NAME } from '../shared/constants.ts';
import { handleAuthAlarm } from './auth-flow.ts';
import { DiagnosticsStore } from './diagnostics-store.ts';
import { createRouter } from './router.ts';

export const EXTENSION_VERSION = '0.1.0';

const clock = {
  now: () => Date.now(),
};

// Top-level synchronous listener registered for MV2 event page alarms lifecycle
alarmsPort.onAlarm((alarm) => {
  if (alarm.name === GITHUB_AUTH_ALARM_NAME) {
    void handleAuthAlarm({
      storage: storagePort,
      alarms: alarmsPort,
      clock,
    });
  }
});

// Diagnostics & Logging infrastructure
const diagnosticsBuffer = new DiagnosticsRingBuffer(500);
const diagnosticsStore = new DiagnosticsStore(storagePort, diagnosticsBuffer);

// Populate diagnostics from storage on startup
void diagnosticsStore.load();

const logger = createLogger({
  clock,
  sink: (entry: LogEntry) => {
    void diagnosticsStore.record(entry);
  },
});

// Register IPC request router
const router = createRouter({
  storage: storagePort,
  alarms: alarmsPort,
  clock,
  logger,
  diagnostics: diagnosticsBuffer,
  version: EXTENSION_VERSION,
});

messagingPort.onMessage(router);
