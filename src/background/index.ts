import { alarmsPort } from '../platform/alarms.ts';

// Top-level synchronous listener registered for MV2 event page alarms lifecycle
alarmsPort.onAlarm((_alarm) => {
  // no-op listener placeholder
});
