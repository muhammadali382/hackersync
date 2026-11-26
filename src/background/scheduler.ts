/**
 * src/background/scheduler.ts
 *
 * Alarm-driven polling/retry scheduler and submission trigger wiring (P4-T5, PLAN §4.3).
 */

import type { Logger } from '../shared/logger.js';
import type { AlarmInfo, AlarmsPort } from '../shared/ports.js';
import {
  RETRY_ALARM_NAME,
  type SubmissionDetectedInput,
  type SyncOrchestrator,
} from './orchestrator.js';

export const SYNC_FLUSH_ALARM_NAME = 'hackersync:sync-flush';

export interface SchedulerDeps {
  readonly alarms: AlarmsPort;
  readonly orchestrator: SyncOrchestrator;
  readonly logger: Logger;
}

export interface SyncScheduler {
  handleAlarm(alarm: AlarmInfo): Promise<void>;
  enqueueAndRun(input: SubmissionDetectedInput): Promise<void>;
  scheduleFlush(delayInMinutes?: number): Promise<void>;
  resumePending(): Promise<number>;
}

export function createSyncScheduler(deps: SchedulerDeps): SyncScheduler {
  let runLock: Promise<void> = Promise.resolve();

  function serialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = runLock.then(fn, fn);
    runLock = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  return {
    async handleAlarm(alarm: AlarmInfo): Promise<void> {
      if (alarm.name !== RETRY_ALARM_NAME && alarm.name !== SYNC_FLUSH_ALARM_NAME) {
        return;
      }
      await serialized(() => deps.orchestrator.flushRunnableJobs());
    },

    async enqueueAndRun(input: SubmissionDetectedInput): Promise<void> {
      const job = await deps.orchestrator.enqueueSubmission(input);
      await serialized(() => deps.orchestrator.processJob(job.id));
    },

    async scheduleFlush(delayInMinutes = 0.05): Promise<void> {
      await deps.alarms.create(SYNC_FLUSH_ALARM_NAME, { delayInMinutes });
    },

    async resumePending(): Promise<number> {
      return serialized(() => deps.orchestrator.flushRunnableJobs());
    },
  };
}
