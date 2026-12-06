/**
 * src/background/migrations.ts
 *
 * Idempotent storage.local schema migration framework (P7-T5, PLAN §5).
 */

import { JobSchema, SyncRecordSchema, defaultSettings, parseSettings } from '../shared/domain.js';
import type { Logger } from '../shared/logger.js';
import type { StoragePort } from '../shared/ports.js';
import { HISTORY_STORAGE_KEY, HistoryEntrySchema, MAX_HISTORY_ENTRIES } from './history.js';
import { JOBS_STORAGE_KEY } from './orchestrator.js';

export const SCHEMA_VERSION_KEY = 'schemaVersion';
export const CURRENT_SCHEMA_VERSION = 1;

export interface MigrationResult {
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly migrated: boolean;
  readonly repairedKeys: readonly string[];
}

export async function runStorageMigrations(
  storage: StoragePort,
  logger?: Logger
): Promise<MigrationResult> {
  const raw = await storage.get([
    SCHEMA_VERSION_KEY,
    'settings',
    'synced',
    HISTORY_STORAGE_KEY,
    JOBS_STORAGE_KEY,
  ]);

  const rawVersion = raw[SCHEMA_VERSION_KEY];
  const fromVersion =
    typeof rawVersion === 'number' && Number.isInteger(rawVersion) && rawVersion >= 0
      ? rawVersion
      : 0;

  if (fromVersion >= CURRENT_SCHEMA_VERSION) {
    return {
      fromVersion,
      toVersion: fromVersion,
      migrated: false,
      repairedKeys: [],
    };
  }

  const updates: Record<string, unknown> = {};
  const repairedKeys: string[] = [];

  // v0 -> v1: normalize settings, synced, history, and jobs
  if (raw['settings'] === undefined) {
    updates['settings'] = defaultSettings();
  } else {
    const parsedSettings = parseSettings(raw['settings']);
    if (!parsedSettings.ok) {
      updates['settings'] = defaultSettings();
      repairedKeys.push('settings');
    }
  }

  if (raw['synced'] !== undefined) {
    const parsedSynced = SyncRecordSchema.safeParse(raw['synced']);
    if (!parsedSynced.success) {
      updates['synced'] = { solves: {}, slugFolders: {} };
      repairedKeys.push('synced');
    }
  }

  if (raw[HISTORY_STORAGE_KEY] !== undefined) {
    const rawHist = raw[HISTORY_STORAGE_KEY];
    if (!Array.isArray(rawHist)) {
      updates[HISTORY_STORAGE_KEY] = [];
      repairedKeys.push(HISTORY_STORAGE_KEY);
    } else {
      const valid = rawHist
        .map((item) => HistoryEntrySchema.safeParse(item))
        .filter((r) => r.success)
        .map((r) => r.data)
        .slice(0, MAX_HISTORY_ENTRIES);
      if (valid.length !== rawHist.length) {
        updates[HISTORY_STORAGE_KEY] = valid;
        repairedKeys.push(HISTORY_STORAGE_KEY);
      }
    }
  }

  if (raw[JOBS_STORAGE_KEY] !== undefined) {
    const rawJobs = raw[JOBS_STORAGE_KEY];
    if (!rawJobs || typeof rawJobs !== 'object' || Array.isArray(rawJobs)) {
      updates[JOBS_STORAGE_KEY] = {};
      repairedKeys.push(JOBS_STORAGE_KEY);
    } else {
      const cleanJobs: Record<string, unknown> = {};
      let dropped = false;
      for (const [id, jobVal] of Object.entries(rawJobs)) {
        const parsedJob = JobSchema.safeParse(jobVal);
        if (parsedJob.success) {
          cleanJobs[id] = parsedJob.data;
        } else {
          dropped = true;
        }
      }
      if (dropped) {
        updates[JOBS_STORAGE_KEY] = cleanJobs;
        repairedKeys.push(JOBS_STORAGE_KEY);
      }
    }
  }

  updates[SCHEMA_VERSION_KEY] = CURRENT_SCHEMA_VERSION;
  await storage.set(updates);

  logger?.info('storage.migrated', {
    fromVersion,
    toVersion: CURRENT_SCHEMA_VERSION,
    repairedKeys,
  });

  return {
    fromVersion,
    toVersion: CURRENT_SCHEMA_VERSION,
    migrated: true,
    repairedKeys,
  };
}
