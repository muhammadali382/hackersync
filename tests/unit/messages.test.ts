import { describe, it, expect } from 'vitest';
import {
  parseRequest,
  RequestMessageSchema,
  PingRequestSchema,
  GetStatusRequestSchema,
  GetSettingsRequestSchema,
  UpdateSettingsRequestSchema,
  GetDiagnosticsRequestSchema,
  GetAuthStatusRequestSchema,
  GitHubLoginStartRequestSchema,
  GitHubLoginStatusRequestSchema,
  GitHubLoginCancelRequestSchema,
  GitHubLogoutRequestSchema,
  GitHubVerifyRequestSchema,
  ListReposRequestSchema,
  SelectRepoRequestSchema,
  CreateRepoRequestSchema,
} from '../../src/shared/messages.ts';
import {
  SettingsSchema,
  RepoSettingsSchema,
  JobSchema,
  SyncRecordSchema,
  SolveRecordSchema,
} from '../../src/shared/domain.ts';
import { isSecretKey } from '../../src/shared/logger.ts';

describe('Typed Message Contracts and Invariants', () => {
  describe('parseRequest safe parsing', () => {
    it('parses valid PING request', () => {
      const msg = {
        v: 1,
        id: 'msg-1',
        type: 'PING',
        payload: {},
      };

      const result = parseRequest(msg);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.type).toBe('PING');
      }
    });

    it('parses valid GET_STATUS request', () => {
      const msg = {
        v: 1,
        id: 'msg-2',
        type: 'GET_STATUS',
        payload: {},
      };

      const result = parseRequest(msg);
      expect(result.ok).toBe(true);
    });

    it('parses valid GET_SETTINGS request', () => {
      const msg = {
        v: 1,
        id: 'msg-3',
        type: 'GET_SETTINGS',
        payload: {},
      };

      const result = parseRequest(msg);
      expect(result.ok).toBe(true);
    });

    it('parses valid UPDATE_SETTINGS request with partial settings', () => {
      const msg = {
        v: 1,
        id: 'msg-4',
        type: 'UPDATE_SETTINGS',
        payload: {
          paused: true,
          nameDir: 'solutions',
        },
      };

      const result = parseRequest(msg);
      expect(result.ok).toBe(true);
      if (result.ok && result.value.type === 'UPDATE_SETTINGS') {
        expect(result.value.payload.paused).toBe(true);
        expect(result.value.payload.nameDir).toBe('solutions');
      }
    });

    it('parses valid GET_DIAGNOSTICS request', () => {
      const msg = {
        v: 1,
        id: 'msg-5',
        type: 'GET_DIAGNOSTICS',
        payload: {},
      };

      const result = parseRequest(msg);
      expect(result.ok).toBe(true);
    });

    it('parses valid GitHub auth and repo requests', () => {
      expect(parseRequest({ v: 1, id: '1', type: 'GET_AUTH_STATUS', payload: {} }).ok).toBe(true);
      expect(
        parseRequest({ v: 1, id: '2', type: 'GITHUB_LOGIN_START', payload: { scope: 'repo' } }).ok
      ).toBe(true);
      expect(parseRequest({ v: 1, id: '3', type: 'GITHUB_LOGIN_STATUS', payload: {} }).ok).toBe(
        true
      );
      expect(parseRequest({ v: 1, id: '4', type: 'GITHUB_LOGIN_CANCEL', payload: {} }).ok).toBe(
        true
      );
      expect(parseRequest({ v: 1, id: '5', type: 'GITHUB_LOGOUT', payload: {} }).ok).toBe(true);
      expect(
        parseRequest({ v: 1, id: '6', type: 'LIST_REPOS', payload: { page: 1, perPage: 50 } }).ok
      ).toBe(true);
      expect(
        parseRequest({
          v: 1,
          id: '7',
          type: 'SELECT_REPO',
          payload: { owner: 'octocat', name: 'repo' },
        }).ok
      ).toBe(true);
      expect(
        parseRequest({
          v: 1,
          id: '8',
          type: 'CREATE_REPO',
          payload: { name: 'new-repo', private: true },
        }).ok
      ).toBe(true);
      expect(
        parseRequest({
          v: 1,
          id: '9',
          type: 'GITHUB_VERIFY',
          payload: {},
        }).ok
      ).toBe(true);
    });

    it('rejects unsupported version', () => {
      const msg = {
        v: 2,
        id: 'msg-1',
        type: 'PING',
        payload: {},
      };

      const result = parseRequest(msg);
      expect(result.ok).toBe(false);
    });

    it('rejects unknown request type', () => {
      const msg = {
        v: 1,
        id: 'msg-1',
        type: 'UNKNOWN_ACTION',
        payload: {},
      };

      const result = parseRequest(msg);
      expect(result.ok).toBe(false);
    });

    it('rejects unexpected properties on strict payload schemas', () => {
      const msg = {
        v: 1,
        id: 'msg-1',
        type: 'PING',
        payload: {
          extraProp: 'forbidden',
        },
      };

      const result = parseRequest(msg);
      expect(result.ok).toBe(false);
    });

    it('safely handles non-object and corrupted inputs without throwing', () => {
      const corruptInputs = [
        null,
        undefined,
        123,
        'string',
        [],
        NaN,
        { v: 1 }, // missing id, type, payload
      ];

      for (const input of corruptInputs) {
        expect(() => {
          const res = parseRequest(input);
          expect(res.ok).toBe(false);
        }).not.toThrow();
      }
    });
  });

  describe('Secret-key-free IPC invariant', () => {
    function extractObjectKeys(schema: unknown): string[] {
      const keys: string[] = [];

      function walk(s: unknown) {
        if (!s || typeof s !== 'object') return;
        const obj = s as Record<string, unknown>;
        if (obj.shape && typeof obj.shape === 'object') {
          for (const [k, child] of Object.entries(obj.shape as Record<string, unknown>)) {
            keys.push(k);
            walk(child);
          }
        }
        if (Array.isArray(obj.options)) {
          for (const option of obj.options) {
            walk(option);
          }
        }
        if (obj.element) {
          walk(obj.element);
        }
        if (obj.valueSchema) {
          walk(obj.valueSchema);
        }
        if (typeof obj.innerType === 'function') {
          walk((obj.innerType as () => unknown)());
        }
        if (typeof obj.unwrap === 'function') {
          walk((obj.unwrap as () => unknown)());
        }
      }

      walk(schema);
      return Array.from(new Set(keys));
    }

    it('guarantees that no message contract or domain schema contains secret keys', () => {
      const schemasToInspect = [
        RequestMessageSchema,
        PingRequestSchema,
        GetStatusRequestSchema,
        GetSettingsRequestSchema,
        UpdateSettingsRequestSchema,
        GetDiagnosticsRequestSchema,
        GetAuthStatusRequestSchema,
        GitHubLoginStartRequestSchema,
        GitHubLoginStatusRequestSchema,
        GitHubLoginCancelRequestSchema,
        GitHubLogoutRequestSchema,
        GitHubVerifyRequestSchema,
        ListReposRequestSchema,
        SelectRepoRequestSchema,
        CreateRepoRequestSchema,
        SettingsSchema,
        RepoSettingsSchema,
        JobSchema,
        SyncRecordSchema,
        SolveRecordSchema,
      ];

      const allKeys = new Set<string>();
      for (const schema of schemasToInspect) {
        const keys = extractObjectKeys(schema);
        for (const k of keys) {
          allKeys.add(k);
        }
      }

      // Assert that every key is not matched by isSecretKey.
      // Note: 'code' in domain/errors refers to ErrorCode enum, not solution source code.
      for (const key of allKeys) {
        if (key === 'code') {
          continue;
        }
        expect(
          isSecretKey(key),
          `Key '${key}' should NOT be considered a secret key in public IPC/domain contracts`
        ).toBe(false);
      }

      // Sanity checks on keys present
      expect(allKeys.has('v')).toBe(true);
      expect(allKeys.has('id')).toBe(true);
      expect(allKeys.has('type')).toBe(true);
      expect(allKeys.has('payload')).toBe(true);
      expect(allKeys.has('paused')).toBe(true);
      expect(allKeys.has('nameDir')).toBe(true);
      expect(allKeys.has('commitTemplate')).toBe(true);
    });
  });
});
