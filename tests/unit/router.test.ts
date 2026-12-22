import { describe, it, expect, beforeEach } from 'vitest';
import { createRouter } from '../../src/background/router.ts';
import { FakeAlarms, FakeClock, FakeStorage } from '../fakes/index.ts';
import { createMockGitHub, type MockGitHub } from '../mocks/github/index.ts';
import { DiagnosticsRingBuffer } from '../../src/shared/diagnostics.ts';
import { createLogger, type LogEntry } from '../../src/shared/logger.ts';
import { ErrorCode } from '../../src/shared/errors.ts';
import { defaultSettings, type Settings } from '../../src/shared/domain.ts';

describe('Background Request Router (PLAN §4.1, P1-T6)', () => {
  let storage: FakeStorage;
  let alarms: FakeAlarms;
  let clock: FakeClock;
  let mockGitHub: MockGitHub;
  let diagnostics: DiagnosticsRingBuffer;
  let logEntries: LogEntry[];
  let router: (msg: unknown) => Promise<any>;

  beforeEach(() => {
    storage = new FakeStorage();
    alarms = new FakeAlarms();
    clock = new FakeClock(1000);
    mockGitHub = createMockGitHub({ clock: { now: () => clock.now() } });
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
      alarms,
      clock,
      logger,
      diagnostics,
      version: '0.1.0',
      fetch: mockGitHub.fetch,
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
      expect(response.data.commitTemplate).toBe('{action}: {title} [{language}]');
      expect(response.data.theme).toBe('lilac');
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

    it('preserves automatic sync mappings when the import prefix changes', async () => {
      const synced = { solves: {}, slugFolders: { problem: 'old-title' } };
      await storage.set({ synced });
      const update = (nameDir: string) =>
        router({ v: 1, id: 'move', type: 'UPDATE_SETTINGS', payload: { nameDir } });
      expect((await update('')).ok).toBe(true);
      expect((await storage.get(['synced'])).synced).toEqual(synced);
      expect((await update('practice')).ok).toBe(true);
      expect((await storage.get(['synced'])).synced).toEqual(synced);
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

  describe('GitHub Auth & Repo Messages', () => {
    it('handles GET_AUTH_STATUS for unauthenticated and authenticated users', async () => {
      // Unauthenticated
      const resUnauth = await router({
        v: 1,
        id: 'auth-1',
        type: 'GET_AUTH_STATUS',
        payload: {},
      });
      expect(resUnauth.ok).toBe(true);
      expect(resUnauth.data.authenticated).toBe(false);
      expect(resUnauth.data.verified).toBe(false);
      expect(resUnauth.data.username).toBeNull();

      // Authenticated
      await storage.set({
        auth: {
          token: 'mock-token',
          username: 'octocat',
          name: 'The Octocat',
          avatarUrl: 'https://avatars.githubusercontent.com/u/583231',
          scope: 'repo',
          verified: true,
        },
      });

      const resAuth = await router({
        v: 1,
        id: 'auth-2',
        type: 'GET_AUTH_STATUS',
        payload: {},
      });
      expect(resAuth.ok).toBe(true);
      expect(resAuth.data.authenticated).toBe(true);
      expect(resAuth.data.verified).toBe(true);
      expect(resAuth.data.username).toBe('octocat');
      expect(resAuth.data.user.username).toBe('octocat');
      expect(resAuth.data.user.scope).toBe('repo');
    });

    it('handles GITHUB_LOGIN_START and GITHUB_LOGIN_STATUS', async () => {
      const startRes = await router({
        v: 1,
        id: 'login-start',
        type: 'GITHUB_LOGIN_START',
        payload: { scope: 'repo' },
      });

      expect(startRes.ok).toBe(true);
      expect(startRes.data.status).toBe('pending');
      expect(startRes.data.displayCode).toBe('WDJB-MJHT');
      expect(startRes.data.verificationUri).toBe('https://github.com/login/device');

      const statusRes = await router({
        v: 1,
        id: 'login-status',
        type: 'GITHUB_LOGIN_STATUS',
        payload: {},
      });

      expect(statusRes.ok).toBe(true);
      expect(statusRes.data.status).toBe('pending');
      expect(statusRes.data.displayCode).toBe('WDJB-MJHT');
    });

    it('handles GITHUB_LOGIN_CANCEL and GITHUB_LOGOUT', async () => {
      // Start flow then cancel
      await router({
        v: 1,
        id: 'start-cancel',
        type: 'GITHUB_LOGIN_START',
        payload: { scope: 'repo' },
      });

      const cancelRes = await router({
        v: 1,
        id: 'cancel-1',
        type: 'GITHUB_LOGIN_CANCEL',
        payload: {},
      });
      expect(cancelRes).toEqual({ ok: true, data: { ok: true } });

      const flowAfterCancel = (await storage.get(['authFlow'])) as {
        authFlow?: { status: string };
      };
      expect(flowAfterCancel.authFlow?.status).toBe('idle');

      // Setup auth and logout
      await storage.set({
        auth: { token: 'tok', username: 'user', scope: 'repo' },
        settings: { repo: { owner: 'user', name: 'repo' } },
      });

      const logoutRes = await router({
        v: 1,
        id: 'logout-1',
        type: 'GITHUB_LOGOUT',
        payload: {},
      });
      expect(logoutRes).toEqual({ ok: true, data: { ok: true } });

      const stored = await storage.get();
      expect(stored.auth).toBeUndefined();
      expect((stored.settings as Record<string, unknown>)?.['repo']).toBeUndefined();
    });

    it('handles GITHUB_VERIFY: recovers identity, handles 401 revocation and network error (0.4)', async () => {
      // 1. Unauthenticated -> NEEDS_AUTH
      const unauthRes = await router({
        v: 1,
        id: 'verify-unauth',
        type: 'GITHUB_VERIFY',
        payload: {},
      });
      expect(unauthRes.ok).toBe(false);
      expect(unauthRes.error.code).toBe(ErrorCode.NEEDS_AUTH);

      // 2. Setup unverified auth
      await storage.set({
        auth: {
          token: 'mock-token',
          username: null,
          scope: 'repo',
          tokenType: 'bearer',
          verified: false,
        },
      });

      // Successful verification
      const verifyRes = await router({
        v: 1,
        id: 'verify-1',
        type: 'GITHUB_VERIFY',
        payload: {},
      });
      expect(verifyRes.ok).toBe(true);
      expect(verifyRes.data).toEqual({
        verified: true,
        username: 'octocat',
      });

      const updatedAuth = (await storage.get(['auth'])).auth as {
        verified: boolean;
        username: string;
      };
      expect(updatedAuth.verified).toBe(true);
      expect(updatedAuth.username).toBe('octocat');

      // 3. Network error: keeps auth, verified remains false, returns NETWORK
      await storage.set({
        auth: {
          token: 'mock-token',
          username: null,
          scope: 'repo',
          tokenType: 'bearer',
          verified: false,
        },
      });
      mockGitHub.inject.throwNextNetworkError('Connection dropped');
      const netRes = await router({
        v: 1,
        id: 'verify-net',
        type: 'GITHUB_VERIFY',
        payload: {},
      });
      expect(netRes.ok).toBe(false);
      expect(netRes.error.code).toBe(ErrorCode.NETWORK);

      const netAuth = (await storage.get(['auth'])).auth as {
        token: string;
        verified: boolean;
      };
      expect(netAuth.token).toBe('mock-token');
      expect(netAuth.verified).toBe(false);

      // 4. 401 error: clears auth, sets authFlow error, returns NEEDS_AUTH
      mockGitHub.inject.failNext(401, {}, { message: 'Bad credentials' });
      const revRes = await router({
        v: 1,
        id: 'verify-401',
        type: 'GITHUB_VERIFY',
        payload: {},
      });
      expect(revRes.ok).toBe(false);
      expect(revRes.error.code).toBe(ErrorCode.NEEDS_AUTH);

      const afterRev = await storage.get(['auth', 'authFlow']);
      expect(afterRev.auth).toBeUndefined();
      expect((afterRev.authFlow as { status: string; error: string }).status).toBe('error');
      expect((afterRev.authFlow as { status: string; error: string }).error).toBe(
        ErrorCode.NEEDS_AUTH
      );
    });

    it('rejects LIST_REPOS, SELECT_REPO, CREATE_REPO when unauthenticated', async () => {
      const listRes = await router({
        v: 1,
        id: 'list-unauth',
        type: 'LIST_REPOS',
        payload: {},
      });
      expect(listRes.ok).toBe(false);
      expect(listRes.error.code).toBe(ErrorCode.NEEDS_AUTH);

      const selectRes = await router({
        v: 1,
        id: 'select-unauth',
        type: 'SELECT_REPO',
        payload: { owner: 'octocat', name: 'my-repo' },
      });
      expect(selectRes.ok).toBe(false);
      expect(selectRes.error.code).toBe(ErrorCode.NEEDS_AUTH);

      const createRes = await router({
        v: 1,
        id: 'create-unauth',
        type: 'CREATE_REPO',
        payload: { name: 'my-repo' },
      });
      expect(createRes.ok).toBe(false);
      expect(createRes.error.code).toBe(ErrorCode.NEEDS_AUTH);
    });

    it.each([true, false])(
      'creates, lists, and selects repositories with private=%s',
      async (isPrivate) => {
        await storage.set({
          auth: { token: 'mock-token', username: 'octocat', scope: 'repo' },
        });

        // 1. Create repo
        const createRes = await router({
          v: 1,
          id: 'create-1',
          type: 'CREATE_REPO',
          payload: { name: 'hackersync-solutions', private: isPrivate },
        });
        expect(createRes.ok).toBe(true);
        expect(createRes.data.repo.name).toBe('hackersync-solutions');
        expect(createRes.data.repo.private).toBe(isPrivate);

        // 2. List repos
        const listRes = await router({
          v: 1,
          id: 'list-1',
          type: 'LIST_REPOS',
          payload: {},
        });
        expect(listRes.ok).toBe(true);
        expect(listRes.data.repos.some((r: any) => r.name === 'hackersync-solutions')).toBe(true);

        const mismatch = await router({
          v: 1,
          id: 'select-mismatched-visibility',
          type: 'SELECT_REPO',
          payload: { owner: 'octocat', name: 'hackersync-solutions', expectedPrivate: !isPrivate },
        });
        expect(mismatch.ok).toBe(false);
        expect(mismatch.error.code).toBe(ErrorCode.VALIDATION_FAILED);

        const before = await storage.get(['settings', 'synced']);
        const implicit = await router({
          v: 1,
          id: 'select-without-visibility',
          type: 'SELECT_REPO',
          payload: { owner: 'octocat', name: 'hackersync-solutions' },
        });
        expect(implicit.ok).toBe(isPrivate);
        if (!isPrivate) {
          expect(implicit.error.code).toBe(ErrorCode.VALIDATION_FAILED);
          expect(await storage.get(['settings', 'synced'])).toEqual(before);
        }

        // 3. Select repo
        const selectRes = await router({
          v: 1,
          id: 'select-1',
          type: 'SELECT_REPO',
          payload: { owner: 'octocat', name: 'hackersync-solutions', expectedPrivate: isPrivate },
        });
        expect(selectRes.ok).toBe(true);
        expect(selectRes.data.repo.exists).toBe(true);

        // Verify stored in storage
        const stored = (await storage.get(['settings'])) as {
          settings?: Settings;
        };
        expect(stored.settings?.repo?.name).toBe('hackersync-solutions');
      }
    );

    it('unlinks only the local repository and leaves the GitHub account connected', async () => {
      const account = { token: 'mock-token', username: 'octocat', scope: 'repo', verified: true };
      await storage.set({
        auth: account,
        onboardingComplete: true,
        settings: {
          ...defaultSettings(),
          paused: true,
          repo: { owner: 'octocat', name: 'sandbox', branch: 'main', private: true },
        },
        synced: { solves: {}, slugFolders: { problem: 'problem' } },
      });
      const result = await router({
        v: 1,
        id: 'unlink-repository',
        type: 'UNLINK_REPO',
        payload: {},
      });
      expect(result.ok).toBe(true);
      const stored = await storage.get(['auth', 'settings', 'onboardingComplete', 'synced']);
      expect(stored.auth).toEqual(account);
      expect(stored.settings).toEqual({ ...defaultSettings(), paused: true });
      expect(stored.onboardingComplete).toBe(false);
      expect(stored.synced).toEqual({ solves: {}, slugFolders: {} });
    });

    it('clears settings.repo on GITHUB_LOGOUT while preserving other settings (Item 8)', async () => {
      await storage.set({
        auth: { token: 'mock-token', username: 'octocat', scope: 'repo', verified: true },
        settings: {
          nameDir: 'hackerrank',
          commitTemplate: 'Add: {title}',
          includeReadme: true,
          includeStatement: 'auto',
          assessmentGuard: true,
          paused: false,
          skipLanguages: [],
          repo: {
            owner: 'octocat',
            name: 'my-solutions',
            branch: 'main',
            private: true,
          },
        },
      });

      const logoutRes = await router({
        v: 1,
        id: 'logout-1',
        type: 'GITHUB_LOGOUT',
        payload: {},
      });
      expect(logoutRes.ok).toBe(true);

      const stored = (await storage.get(['auth', 'settings'])) as {
        auth?: unknown;
        settings?: Settings;
      };
      expect(stored.auth).toBeUndefined();
      expect(stored.settings).toBeDefined();
      expect(stored.settings?.repo).toBeUndefined();
      expect(stored.settings?.nameDir).toBe('hackerrank');
      expect(stored.settings?.commitTemplate).toBe('Add: {title}');
    });

    it('returns NEEDS_AUTH and does not send expired token when token is expired (Item 9)', async () => {
      // Set auth with expired token (expiresAt 500, clock is 1000)
      await storage.set({
        auth: {
          token: 'expired-token',
          username: 'octocat',
          scope: 'repo',
          expiresAt: 500,
          verified: true,
        },
      });

      const listRes = await router({
        v: 1,
        id: 'list-expired',
        type: 'LIST_REPOS',
        payload: {},
      });

      expect(listRes.ok).toBe(false);
      expect(listRes.error.code).toBe(ErrorCode.NEEDS_AUTH);
    });

    it('handles DEV_PUSH_SMOKE with custom slug in dev mode (Item 10)', async () => {
      (globalThis as any).__HACKERSYNC_DEV__ = true;
      await storage.set({
        auth: { token: 'mock-token', username: 'octocat', scope: 'repo', verified: true },
        settings: {
          ...defaultSettings,
          repo: { owner: 'octocat', name: 'my-sandbox', branch: 'main', private: true },
        },
      });

      const res = await router({
        v: 1,
        id: 'smoke-1',
        type: 'DEV_PUSH_SMOKE',
        payload: { slug: 'custom-slug' },
      });

      expect(res.ok).toBe(true);
      expect(res.data.result.status).toBe('committed');
      (globalThis as any).__HACKERSYNC_DEV__ = false;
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
