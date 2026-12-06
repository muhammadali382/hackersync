import { describe, expect, it } from 'vitest';

import {
  CURRENT_SCHEMA_VERSION,
  SCHEMA_VERSION_KEY,
  runStorageMigrations,
} from '../../src/background/migrations.js';
import { defaultSettings } from '../../src/shared/domain.js';
import { FakeStorage } from '../fakes/index.js';

describe('P7-T5 storage migration framework', () => {
  it('initializes fresh storage from version 0 to CURRENT_SCHEMA_VERSION', async () => {
    const storage = new FakeStorage();
    const res = await runStorageMigrations(storage);

    expect(res.fromVersion).toBe(0);
    expect(res.toVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(res.migrated).toBe(true);
    expect(res.repairedKeys).toEqual([]);

    const stored = await storage.get([SCHEMA_VERSION_KEY, 'settings']);
    expect(stored[SCHEMA_VERSION_KEY]).toBe(CURRENT_SCHEMA_VERSION);
    expect(stored['settings']).toEqual(defaultSettings());
  });

  it('repairs corrupted storage entries while preserving valid data', async () => {
    const storage = new FakeStorage();
    await storage.set({
      settings: { paused: 'not-a-boolean' },
      synced: 'corrupt-string',
      history: [{ id: 'bad' }],
      jobs: {
        valid: {
          id: 'valid',
          submissionId: '1',
          slug: 'two-sum',
          state: 'ENQUEUED',
          createdAt: 100,
          updatedAt: 100,
          attempts: 0,
        },
        broken: { id: 'broken' },
      },
    });

    const res = await runStorageMigrations(storage);
    expect(res.migrated).toBe(true);
    expect(res.repairedKeys).toEqual(['settings', 'synced', 'history', 'jobs']);

    const after = await storage.get(['settings', 'synced', 'history', 'jobs']);
    expect(after['settings']).toEqual(defaultSettings());
    expect(after['synced']).toEqual({ solves: {}, slugFolders: {} });
    expect(after['history']).toEqual([]);
    expect(Object.keys(after['jobs'] as Record<string, unknown>)).toEqual(['valid']);
  });

  it('is idempotent when already at CURRENT_SCHEMA_VERSION or higher', async () => {
    const storage = new FakeStorage();
    await storage.set({ [SCHEMA_VERSION_KEY]: CURRENT_SCHEMA_VERSION });

    const res = await runStorageMigrations(storage);
    expect(res.migrated).toBe(false);
    expect(res.toVersion).toBe(CURRENT_SCHEMA_VERSION);
  });
});
