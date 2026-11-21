import { describe, it, expect, beforeEach } from 'vitest';
import { createRouter } from '../../src/background/router.ts';
import { FakeClock, FakeStorage } from '../fakes/index.ts';
import { DiagnosticsRingBuffer } from '../../src/shared/diagnostics.ts';
import { createLogger, type LogEntry } from '../../src/shared/logger.ts';
import { ErrorCode } from '../../src/shared/errors.ts';
import type { Settings } from '../../src/shared/domain.ts';

describe('Background Request Router (PLAN §4.1, P1-T6)', () => {
  let storage: FakeStorage;
  let clock: FakeClock;
  let diagnostics: DiagnosticsRingBuffer;
  let logEntries: LogEntry[];
  let router: (msg: unknown) => Promise<any>;

  beforeEach(() => {
    storage = new FakeStorage();
    clock = new FakeClock(1000);
    diagnostics = new DiagnosticsRingBuffer(50);
    logEntries = [];

    const logger = createLogger({
      clock,
      sink: (entry) => {
        logEntries.push(entry);
        diagnostics.push(entry);
      },
    });

    router = createRouter({
      storage,
      clock,
      logger,
      diagnostics,
      version: '0.1.0',
    });
  });

  describe('PING', () => {
    it('returns pong with injected time and version', async () => {
      const response = await router({
        v: 1,
        id: 'msg-ping',
        type: 'PING',
        payload: {},
      });

      expect(response).toEqual({
        ok: true,
        data: {
          pong: true,
          time: 1000,
          version: '0.1.0',
        },
      });

      expect(logEntries.some((l) => l.msg === 'Handled IPC request')).toBe(true);
    });
  });

  describe('GET_STATUS', () => {
    it('returns idle status when unpaused', async () => {
      const response = await router({
        v: 1,
        id: 'msg-status-1',
        type: 'GET_STATUS',
        payload: {},
      });

      expect(response).toEqual({
        ok: true,
        data: {
          state: 'idle',
          activeJobCount: 0,
          paused: false,
          version: '0.1.0',
        },
      });
    });

    it('returns paused status when settings.paused is true', async () => {
      await storage.set({
        settings: {
          nameDir: '',
          commitTemplate: 'Add: {title} [{language}]',
          includeReadme: true,
          includeStatement: 'auto',
          assessmentGuard: true,
          paused: true,
          skipLanguages: [],
        },
      });

      const response = await router({
        v: 1,
        id: 'msg-status-2',
        type: 'GET_STATUS',
        payload: {},
      });

      expect(response).toEqual({
        ok: true,
        data: {
          state: 'paused',
          activeJobCount: 0,
          paused: true,
          version: '0.1.0',
        },
      });
    });
  });

  describe('GET_SETTINGS', () => {
    it('returns default settings if storage has none', async () => {
      const response = await router({
        v: 1,
        id: 'msg-settings-1',
        type: 'GET_SETTINGS',
        payload: {},
      });

      expect(response.ok).toBe(true);
      expect(response.data.nameDir).toBe('');
      expect(response.data.paused).toBe(false);
      expect(response.data.commitTemplate).toBe('Add: {title} [{language}]');
    });

    it('returns stored settings if present', async () => {
      await storage.set({
        settings: {
          nameDir: 'custom-dir',
          commitTemplate: 'My commit: {title}',
          includeReadme: false,
          includeStatement: 'never',
          assessmentGuard: false,
          paused: true,
          skipLanguages: ['java'],
        },
      });

      const response = await router({
        v: 1,
        id: 'msg-settings-2',
        type: 'GET_SETTINGS',
        payload: {},
      });

      expect(response.ok).toBe(true);
      expect(response.data.nameDir).toBe('custom-dir');
      expect(response.data.paused).toBe(true);
      expect(response.data.skipLanguages).toEqual(['java']);
    });
  });

  describe('UPDATE_SETTINGS', () => {
    it('updates partial settings, saves to storage, and returns updated settings', async () => {
      const response = await router({
        v: 1,
        id: 'msg-update-1',
        type: 'UPDATE_SETTINGS',
        payload: {
          nameDir: 'algorithms/practice',
          paused: true,
        },
      });

      expect(response.ok).toBe(true);
      expect(response.data.nameDir).toBe('algorithms/practice');
      expect(response.data.paused).toBe(true);
      expect(response.data.includeReadme).toBe(true); // preserved default

      // Verify persisted in storage
      const stored = (await storage.get(['settings'])) as { settings?: Settings };
      expect(stored.settings?.nameDir).toBe('algorithms/practice');
      expect(stored.settings?.paused).toBe(true);
    });

    it('rejects invalid settings and returns INVALID_PAYLOAD without changing storage', async () => {
      const response = await router({
        v: 1,
        id: 'msg-update-2',
        type: 'UPDATE_SETTINGS',
        payload: {
          nameDir: 'invalid/three/segment/path',
        },
      });

      expect(response.ok).toBe(false);
      expect(response.error.code).toBe(ErrorCode.INVALID_PAYLOAD);
      expect(response.error.message).toContain('nameDir');

      // Verify storage was not corrupted
      const stored = await storage.get(['settings']);
      expect(stored.settings).toBeUndefined();
    });
  });

  describe('GET_DIAGNOSTICS', () => {
    it('returns ring buffer snapshot', async () => {
      // Send a few requests to populate diagnostics buffer
      await router({ v: 1, id: 'diag-1', type: 'PING', payload: {} });

      const response = await router({
        v: 1,
        id: 'diag-2',
        type: 'GET_DIAGNOSTICS',
        payload: {},
      });

      expect(response.ok).toBe(true);
      expect(Array.isArray(response.data.entries)).toBe(true);
      expect(response.data.entries.length).toBeGreaterThan(0);
    });
  });

  describe('Invalid and Malformed Requests', () => {
    it('returns BAD_REQUEST for unknown request type', async () => {
      const response = await router({
        v: 1,
        id: 'msg-unknown',
        type: 'UNKNOWN_TYPE',
        payload: {},
      });

      expect(response.ok).toBe(false);
      expect(response.error.code).toBe(ErrorCode.BAD_REQUEST);
    });

    it('returns BAD_REQUEST for missing fields', async () => {
      const response = await router({
        v: 1,
        // missing id and type
      });

      expect(response.ok).toBe(false);
      expect(response.error.code).toBe(ErrorCode.BAD_REQUEST);
    });
  });
});
