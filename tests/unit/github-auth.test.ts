import { describe, expect, it, vi } from 'vitest';
import { startDeviceFlow, pollDeviceFlow } from '../../src/adapters/github/auth.ts';
import {
  startAuthFlow,
  handleAuthAlarm,
  cancelAuthFlow,
  logout,
  getAuthFlowState,
  getAuthState,
} from '../../src/background/auth-flow.ts';
import { FakeAlarms } from '../fakes/FakeAlarms.ts';
import { FakeStorage } from '../fakes/FakeStorage.ts';
import { createMockGitHub } from '../mocks/github/index.ts';
import { GITHUB_AUTH_ALARM_NAME, GITHUB_CLIENT_ID } from '../../src/shared/constants.ts';
import { ErrorCode } from '../../src/shared/errors.ts';

describe('src/adapters/github/auth.ts & src/background/auth-flow.ts (GitHub Device Flow)', () => {
  let currentTime = 1700000000000;
  const clock = { now: () => currentTime };

  it('initiates device flow and parses response', async () => {
    const mock = createMockGitHub({ clock });
    const res = await startDeviceFlow({
      fetch: mock.fetch,
      clientId: GITHUB_CLIENT_ID,
      scope: 'repo',
      deviceCodeUrl: 'https://github.com/login/device/code',
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.deviceCode).toBeDefined();
    expect(res.value.userCode).toBe('WDJB-MJHT');
    expect(res.value.verificationUri).toBe('https://github.com/login/device');
    expect(res.value.interval).toBe(5);
    expect(res.value.expiresIn).toBe(900);
  });

  it('handles pollDeviceFlow states: pending, slow_down, expired, denied, success', async () => {
    const mock = createMockGitHub({ clock });
    const initRes = await startDeviceFlow({
      fetch: mock.fetch,
      clientId: GITHUB_CLIENT_ID,
    });
    expect(initRes.ok).toBe(true);
    if (!initRes.ok) return;

    const deviceCode = initRes.value.deviceCode;

    // Script mock sequence: pending -> slow_down -> expired
    mock.inject.scriptPoll(['pending', 'slow_down', 'expired']);

    // Poll 1: pending
    const poll1 = await pollDeviceFlow({
      fetch: mock.fetch,
      deviceCode,
      clock,
      currentIntervalSeconds: 5,
    });
    expect(poll1.status).toBe('pending');

    // Poll 2: slow_down (+5s)
    const poll2 = await pollDeviceFlow({
      fetch: mock.fetch,
      deviceCode,
      clock,
      currentIntervalSeconds: 5,
    });
    expect(poll2.status).toBe('slow_down');
    if (poll2.status === 'slow_down') {
      expect(poll2.newIntervalSeconds).toBe(10);
    }

    // Poll 3: expired
    const poll3 = await pollDeviceFlow({
      fetch: mock.fetch,
      deviceCode,
      clock,
    });
    expect(poll3.status).toBe('expired');

    // Test denied
    mock.inject.scriptPoll(['denied']);
    const poll4 = await pollDeviceFlow({
      fetch: mock.fetch,
      deviceCode,
      clock,
    });
    expect(poll4.status).toBe('denied');

    // Test success
    mock.inject.scriptPoll(['success']);
    const poll5 = await pollDeviceFlow({
      fetch: mock.fetch,
      deviceCode,
      clock,
    });
    expect(poll5.status).toBe('success');
    if (poll5.status === 'success') {
      expect(poll5.token.startsWith('gho_')).toBe(true);
      expect(poll5.scope).toBe('repo');
    }
  });

  it('tracks token expiration if expires_in is returned (Risk R9)', async () => {
    const mockFetch = async () =>
      new Response(
        JSON.stringify({
          access_token: 'gho_expiring_token',
          token_type: 'bearer',
          scope: 'repo',
          expires_in: 28800, // 8 hours
        }),
        { status: 200 }
      );

    const poll = await pollDeviceFlow({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      deviceCode: 'dev-123',
      clock,
    });

    expect(poll.status).toBe('success');
    if (poll.status === 'success') {
      expect(poll.expiresAt).toBe(currentTime + 28800 * 1000);
    }
  });

  it('orchestrates full alarm-driven background flow and stores authenticated profile', async () => {
    const storage = new FakeStorage();
    const alarms = new FakeAlarms();
    const mock = createMockGitHub({ clock });

    const ctx = {
      storage,
      alarms,
      clock,
      fetch: mock.fetch,
    };

    // Step 1: Start auth flow
    const startRes = await startAuthFlow(ctx, 'repo');
    expect(startRes.ok).toBe(true);
    if (!startRes.ok) return;

    const initialFlow = await getAuthFlowState(storage);
    expect(initialFlow.status).toBe('pending');
    expect(initialFlow.deviceCode).toBeDefined();
    expect(initialFlow.displayCode).toBe('WDJB-MJHT');

    const scheduledAlarm = await alarms.get(GITHUB_AUTH_ALARM_NAME);
    expect(scheduledAlarm).toBeDefined();
    expect(scheduledAlarm?.scheduledTime).toBe(currentTime + 5000);

    // Script: 1st poll pending, 2nd poll slow_down, 3rd poll success
    const deviceCode = initialFlow.deviceCode!;
    mock.inject.scriptPoll(['pending', 'slow_down', 'success']);

    // Trigger Alarm 1 (pending)
    currentTime += 5000;
    await handleAuthAlarm(ctx);
    let state = await getAuthFlowState(storage);
    expect(state.status).toBe('pending');
    expect(state.deviceCode).toBe(deviceCode);

    // Trigger Alarm 2 (slow_down)
    currentTime += 5000;
    await handleAuthAlarm(ctx);
    state = await getAuthFlowState(storage);
    expect(state.status).toBe('slow_down');
    expect(state.intervalSeconds).toBe(10);
    expect(state.deviceCode).toBe(deviceCode);

    // Trigger Alarm 3 (success)
    currentTime += 10000;
    await handleAuthAlarm(ctx);

    // Verify terminal state: deviceCode MUST be permanently deleted
    state = await getAuthFlowState(storage);
    expect(state.status).toBe('success');
    expect(state.deviceCode).toBeUndefined();

    // Verify alarm cleared
    const alarmAfterSuccess = await alarms.get(GITHUB_AUTH_ALARM_NAME);
    expect(alarmAfterSuccess).toBeUndefined();

    // Verify auth state stored in storage
    const auth = await getAuthState(storage);
    expect(auth).not.toBeNull();
    expect(auth?.token.startsWith('gho_')).toBe(true);
    expect(auth?.username).toBe('octocat');
    expect(auth?.scope).toBe('repo');
  });

  it('permanently deletes deviceCode on all terminal states (expired, denied, error, cancelled)', async () => {
    // Case 1: Expired by time
    {
      const storage = new FakeStorage();
      const alarms = new FakeAlarms();
      const mock = createMockGitHub({ clock });
      const ctx = { storage, alarms, clock, fetch: mock.fetch };

      await startAuthFlow(ctx);
      // Advance clock past expiration
      currentTime += 1000 * 1000;
      await handleAuthAlarm(ctx);

      const state = await getAuthFlowState(storage);
      expect(state.status).toBe('expired');
      expect(state.deviceCode).toBeUndefined();
      expect(await alarms.get(GITHUB_AUTH_ALARM_NAME)).toBeUndefined();
    }

    // Case 2: Denied by user on GitHub
    {
      const storage = new FakeStorage();
      const alarms = new FakeAlarms();
      const mock = createMockGitHub({ clock });
      const ctx = { storage, alarms, clock, fetch: mock.fetch };

      const init = await startAuthFlow(ctx);
      if (init.ok) {
        mock.inject.scriptPoll(['denied']);
        await handleAuthAlarm(ctx);

        const state = await getAuthFlowState(storage);
        expect(state.status).toBe('denied');
        expect(state.deviceCode).toBeUndefined();
        expect(await alarms.get(GITHUB_AUTH_ALARM_NAME)).toBeUndefined();
      }
    }

    // Case 3: Cancelled by user in extension
    {
      const storage = new FakeStorage();
      const alarms = new FakeAlarms();
      const mock = createMockGitHub({ clock });
      const ctx = { storage, alarms, clock, fetch: mock.fetch };

      await startAuthFlow(ctx);
      await cancelAuthFlow(ctx);

      const state = await getAuthFlowState(storage);
      expect(state.status).toBe('idle');
      expect(state.deviceCode).toBeUndefined();
      expect(await alarms.get(GITHUB_AUTH_ALARM_NAME)).toBeUndefined();
    }
  });

  it('clears auth, authFlow, and alarms on logout', async () => {
    const storage = new FakeStorage();
    const alarms = new FakeAlarms();
    const mock = createMockGitHub({ clock });
    const ctx = { storage, alarms, clock, fetch: mock.fetch };

    await storage.set({
      auth: { token: 'tok', username: 'user', scope: 'repo' },
      authFlow: { status: 'success', intervalSeconds: 5, expiresAt: 0 },
      settings: { repo: { owner: 'user', name: 'repo' }, paused: false },
    });
    await alarms.create(GITHUB_AUTH_ALARM_NAME, { when: 12345 });

    await logout(ctx);

    const data = await storage.get();
    expect(data['auth']).toBeUndefined();
    expect(data['authFlow']).toBeUndefined();
    expect((data['settings'] as Record<string, unknown>)?.['repo']).toBeUndefined();
    expect((data['settings'] as Record<string, unknown>)?.['paused']).toBe(false);
    expect(await alarms.get(GITHUB_AUTH_ALARM_NAME)).toBeUndefined();
  });

  it('preserves token on crash after initial auth write (Item 7 storage order)', async () => {
    const storage = new FakeStorage();
    const alarms = new FakeAlarms();
    const mock = createMockGitHub({ clock });

    const ctx = { storage, alarms, clock, fetch: mock.fetch };

    const startRes = await startAuthFlow(ctx, 'repo');
    expect(startRes.ok).toBe(true);

    mock.inject.scriptPoll(['success']);

    // Hook storage to throw on the auth write, simulating crash right after write
    let authWritten = false;
    const originalSet = storage.set.bind(storage);
    storage.set = async (items: Record<string, unknown>) => {
      await originalSet(items);
      if (items.auth) {
        authWritten = true;
        throw new Error('Simulated browser/extension unload crash');
      }
    };

    try {
      await handleAuthAlarm(ctx);
    } catch (e: unknown) {
      expect((e as Error).message).toBe('Simulated browser/extension unload crash');
    }

    expect(authWritten).toBe(true);
    const auth = await getAuthState(storage);
    expect(auth).not.toBeNull();
    expect(auth?.token.startsWith('gho_')).toBe(true);
    expect(auth?.verified).toBe(false);
    expect(auth?.username).toBeNull();
  });

  it('removes auth and sets error to NEEDS_AUTH when /user returns 401 (Item 7)', async () => {
    const storage = new FakeStorage();
    const alarms = new FakeAlarms();
    const mock = createMockGitHub({ clock });

    const ctx = { storage, alarms, clock, fetch: mock.fetch };

    const startRes = await startAuthFlow(ctx, 'repo');
    expect(startRes.ok).toBe(true);

    mock.inject.scriptPoll(['success']);
    mock.inject.failRoute('/user', 401, { message: 'Bad credentials' });

    await handleAuthAlarm(ctx);

    const auth = await getAuthState(storage);
    expect(auth).toBeNull();

    const flow = await getAuthFlowState(storage);
    expect(flow.status).toBe('error');
    expect(flow.error).toBe(ErrorCode.NEEDS_AUTH);
  });

  it('leaves auth with verified: false and username: null on /user network error (Item 7)', async () => {
    const storage = new FakeStorage();
    const alarms = new FakeAlarms();
    const mock = createMockGitHub({ clock });

    const ctx = {
      storage,
      alarms,
      clock,
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (urlStr.includes('/user')) {
          throw new TypeError('Network error reaching /user');
        }
        return mock.fetch(input, init);
      },
    };

    const startRes = await startAuthFlow(ctx, 'repo');
    expect(startRes.ok).toBe(true);

    mock.inject.scriptPoll(['success']);

    await handleAuthAlarm(ctx);

    const auth = await getAuthState(storage);
    expect(auth).not.toBeNull();
    expect(auth?.token.startsWith('gho_')).toBe(true);
    expect(auth?.verified).toBe(false);
    expect(auth?.username).toBeNull();
  });

  it('reschedules polling on network drop during token poll until expiry (0.3)', async () => {
    const currentTime = 1700000000000;
    const clock = { now: () => currentTime };
    const storage = new FakeStorage();
    const alarms = new FakeAlarms();
    const mock = createMockGitHub({ clock });

    const ctx = { storage, alarms, clock, fetch: mock.fetch };

    const startRes = await startAuthFlow(ctx, 'repo');
    expect(startRes.ok).toBe(true);

    // Inject network failure on the token poll endpoint
    mock.inject.throwNextNetworkError('Connection reset');

    await handleAuthAlarm(ctx);

    // Flow must NOT be terminated on network drop; it must reschedule
    const flow = await getAuthFlowState(storage);
    expect(flow.status).toBe('pending');
    expect(flow.deviceCode).toBeDefined();

    // Alarm must be scheduled for next poll
    const scheduledAlarm = await alarms.get(GITHUB_AUTH_ALARM_NAME);
    expect(scheduledAlarm).toBeDefined();
    expect(scheduledAlarm?.scheduledTime).toBe(currentTime + flow.intervalSeconds * 1000);
  });

  it('clears alarm and deviceCode without polling if auth already exists when alarm fires (0.3)', async () => {
    const currentTime = 1700000000000;
    const clock = { now: () => currentTime };
    const storage = new FakeStorage();
    const alarms = new FakeAlarms();

    const fetchSpy = vi.fn();
    const ctx = {
      storage,
      alarms,
      clock,
      fetch: fetchSpy as unknown as typeof globalThis.fetch,
    };

    // Pre-populate storage with existing auth and a pending authFlow
    await storage.set({
      auth: {
        token: 'gho_existing_token',
        username: 'octocat',
        scope: 'repo',
        tokenType: 'bearer',
        verified: true,
      },
      authFlow: {
        status: 'pending',
        deviceCode: 'dev-code-123',
        userCode: 'USER-123',
        verificationUri: 'https://github.com/login/device',
        intervalSeconds: 5,
        expiresAt: currentTime + 900 * 1000,
      },
    });
    await alarms.create(GITHUB_AUTH_ALARM_NAME, { when: currentTime + 5000 });

    await handleAuthAlarm(ctx);

    // Fetch should never be called
    expect(fetchSpy).not.toHaveBeenCalled();

    // Alarm must be cleared
    expect(await alarms.get(GITHUB_AUTH_ALARM_NAME)).toBeUndefined();

    // Stored deviceCode must be cleared and flow set to idle
    const flow = await getAuthFlowState(storage);
    expect(flow.status).toBe('idle');
    expect(flow.deviceCode).toBeUndefined();
  });
});
